// 作業の途中に送った指示: Kiroが途中で読むか、応答の後に渡すか、止めて渡すか。
// 元にした仕様: features/ の「途中の指示」「作業中の会話」、docs/usage.md の「作業中のセッションに入る」。
// 細かい順番は orders.ts、tasks.ts、acp.ts。Kiroの側は、読む、受け取った答え、応答の終わりの、すべての順を考える。
module orders {
  // Kiroは、読まないまま応答が終わった指示を捨てるか。捨てるものと、次の応答に残すものの両方を調べる
  const DROPS: bool

  pure val IDS = Set(1, 2)
  type At =
      Unsent   // まだ書いていない
    | Held     // アプリが持っている（読まれたと分かっていない）
    | Settled  // 読まれたか、応答の後に渡した。アプリの手を離れた

  var at: int -> At
  var inKiro: int -> bool      // Kiroの待ち列に入っている
  var gone: int -> bool        // 「読んだ」という知らせが、アプリに届く途中
  var seen: int -> int         // 記録用: Kiroが実際に読んだ回数
  var turn: bool               // 応答の途中
  var over: bool               // 報告を受け取り、作業が終わった
  var falls: int               // Kiroが落ちたか、止めて渡した回数

  action init = all {
    at' = IDS.mapBy(_ => Unsent), inKiro' = IDS.mapBy(_ => false), gone' = IDS.mapBy(_ => false),
    seen' = IDS.mapBy(_ => 0), turn' = true, over' = false, falls' = 0,
  }
  action keep = all { over' = over, falls' = falls }

  /** 利用者が書く。応答の途中なら、すぐにKiroへ渡す */
  action writes(i: int): bool = all { at.get(i) == Unsent, not(over),
    at' = at.set(i, Held), inKiro' = inKiro.set(i, turn), gone' = gone, seen' = seen, turn' = turn, keep }
  /** Kiroが、操作の区切りで読む。知らせは、少し遅れて届く */
  action reads(i: int): bool = all { turn, inKiro.get(i),
    inKiro' = inKiro.set(i, false), seen' = seen.setBy(i, n => n + 1), gone' = gone.set(i, true),
    at' = at, turn' = turn, keep }
  action told(i: int): bool = all { gone.get(i),
    gone' = gone.set(i, false), at' = at.set(i, Settled), inKiro' = inKiro, seen' = seen, turn' = turn, keep }
  /** 応答が終わる。知らせは、応答の終わりより先に届く（1本の道で、順番どおりに届くため） */
  action turnEnds = all { turn, IDS.forall(i => not(gone.get(i))),
    turn' = false, inKiro' = if (DROPS) IDS.mapBy(_ => false) else inKiro,
    at' = at, gone' = gone, seen' = seen, keep }
  /** 読まれていない分があれば、次の文としてまとめて渡し、なければ報告を受け取る */
  action hands = all { not(turn), not(over),
    val left = IDS.filter(i => at.get(i) == Held)
    if (left == Set()) all { over' = true, turn' = turn, at' = at, seen' = seen, inKiro' = inKiro, gone' = gone, falls' = falls }
    else all { turn' = true, over' = over, falls' = falls, inKiro' = inKiro, gone' = gone,
      at' = IDS.mapBy(i => if (i.in(left)) Settled else at.get(i)),
      seen' = IDS.mapBy(i => if (i.in(left)) seen.get(i) + 1 else seen.get(i)) } }
  /** Kiroが落ちたか、指示をすぐ渡すために応答を止めた。知らせは届かないことがある。会話の記録を渡して続ける */
  action breaks = all { turn, falls < 1,
    turn' = false, falls' = falls + 1, over' = over, inKiro' = IDS.mapBy(_ => false),
    gone' = IDS.mapBy(_ => false), at' = at, seen' = seen }
  /** 応答の合間に書かれていて、まだ渡していない分を、応答が始まった時に渡す */
  action passes(i: int): bool = all { turn, at.get(i) == Held, not(inKiro.get(i)), not(gone.get(i)),
    inKiro' = inKiro.set(i, true), at' = at, gone' = gone, seen' = seen, turn' = turn, keep }

  /** 持っている指示を渡さずに、次の応答が始まる。報告を読めずに聞き直す時と、準備の間に書かれた指示がある時（actors.ts、tasks.ts） */
  action reasks = all { not(turn), not(over),
    turn' = true, at' = at, inKiro' = inKiro, gone' = gone, seen' = seen, keep }

  action step = any { turnEnds, hands, breaks, reasks,
    nondet i = IDS.oneOf() any { writes(i), reads(i), told(i), passes(i) } }

  /** O1 作業が終わった時、送った指示は、どれも1回は読まれている */
  val neverLost = over implies IDS.forall(i => at.get(i) == Unsent or seen.get(i) >= 1)
  /** O2 Kiroが落ちない限り、同じ指示を2回渡さない */
  val onlyOnce = falls == 0 implies IDS.forall(i => seen.get(i) <= 1)
  /** O3 落ちた時も、2回まで */
  val atMostTwice = IDS.forall(i => seen.get(i) <= 2)

  // 確かめ用: わざと破れるはずの性質。破れれば、モデルがその状態まで動けている（何も起きないモデルではない）
  val sawAllSeen = not(over and IDS.forall(i => seen.get(i) >= 1))
}
module orders_now { import orders(DROPS = true).* }
// Kiroが、読まなかった指示を次の応答まで持ち越す相手だったら
module orders_carry { import orders(DROPS = false).* }
