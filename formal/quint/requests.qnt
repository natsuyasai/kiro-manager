// 1つの依頼の進み方: 指示、計画、承認、作業、完了の報告と、すべて停止。
// 元にした仕様: features/ の「任せ方」「メインセッションに任せる」「複数の依頼を任せる」、
//               docs/permissions.md の「任せ方を選ぶ」、docs/usage.md の「止める」。細かい順番は lead.ts、main.ts、plans.ts。
// メインセッションは信用しない。返事の中で、どの操作でも、どの順でも頼むものとする。
module requests {
  // ── 直した所。trueが今の仕様、falseは直す前 ──
  const FIX_FINISH: bool  // 利用者に戻した作業も、終わっていなければ、完了の報告を断る
  const FIX_HALT: bool    // すべて停止したら、返事に残っている操作も行わない
  const FIX_PAUSED: bool  // 止めた計画は、利用者の指示がなければ、終わったことにしない

  type Plan = NoPlan | Active | Paused | Ended
  type Work =
      Free     // まだない
    | Led      // メインセッションに任せた、終わっていない作業
    | Yours    // 終わっていないが、利用者が見る作業（任せるのをやめたもの、計画のない時に許可したもの）
    | Over     // 終わった（マージ待ちも含む）
  type Main =
      Idle
    | Thinking // Kiroが考えている
    | Acting   // 返事を読み、中の操作を1つずつ行っている（フォルダを調べる間は時間がかかる）

  pure val IDS = Set(1, 2)
  pure val WORDS = 2           // 利用者が書く回数の上限

  var all_: bool               // 任せ方が「計画も任せる」か
  var plan: Plan
  var card: bool               // 承認を待つ計画が出ている
  var works: int -> Work
  var main: Main
  var inbox: bool              // まだ渡していない、利用者の文がある
  var asked: bool              // 今の返事は、利用者の文への返事か
  var skipped: bool            // 今の返事で、もう承認なしの計画を始めた
  var free: bool               // 次の計画を、承認なしで始めてよい印（lead.ts の free）
  // 記録用
  var words: int               // 利用者が書いた回数
  var autos: int               // 承認なしで始めた計画の数
  var calm: bool               // すべて停止した後、利用者がまだ何もしていない
  var broke: Set[str]          // 起きてはいけないこと

  type S = { plan: Plan, card: bool, works: int -> Work, main: Main, inbox: bool, asked: bool,
    skipped: bool, free: bool, words: int, autos: int, calm: bool, broke: Set[str] }
  val s: S = { plan: plan, card: card, works: works, main: main, inbox: inbox, asked: asked,
    skipped: skipped, free: free, words: words, autos: autos, calm: calm, broke: broke }
  action go(n: S): bool = all {
    all_' = all_, plan' = n.plan, card' = n.card, works' = n.works, main' = n.main, inbox' = n.inbox,
    asked' = n.asked, skipped' = n.skipped, free' = n.free, words' = n.words, autos' = n.autos,
    calm' = n.calm, broke' = n.broke,
  }

  action init = all {
    nondet a = Bool.oneOf() all_' = a,
    plan' = NoPlan, card' = false, works' = IDS.mapBy(_ => Free), main' = Idle, inbox' = false,
    asked' = false, skipped' = false, free' = false, words' = 0, autos' = 0, calm' = false, broke' = Set(),
  }

  /** 新しく何かが始まった。すべて停止した後なら、起きてはいけない */
  def begins(n: S): S = if (n.calm) { ...n, broke: n.broke.union(Set("止めた後に始まった")) } else n
  /** 「調べる、質問する」などを先にした指示では、その後の計画も同じ指示のものとみなす */
  def leads(n: S): S = if (n.asked and not(n.skipped)) { ...n, free: true } else n

  // ── 利用者 ──
  action says = all { words < WORDS, go({ ...s, inbox: true, words: words + 1, calm: false }) }
  action approves = all { card, go({ ...s, card: false, plan: if (plan == Paused) Paused else Active, calm: false }) }
  /** 計画にない作業のカードを許可する。計画が進行中なら任せ、なければ利用者が見る（plans.ts adopt） */
  action opens(i: int): bool = all { works.get(i) == Free, words > 0,
    go({ ...s, works: works.set(i, if (plan == Active) Led else Yours), calm: false }) }
  action closes(i: int): bool = all { works.get(i) == Yours, go({ ...s, works: works.set(i, Over), calm: false }) }
  action resumes = all { plan == Paused, go({ ...s, plan: Active, calm: false }) }
  action stopsAll = all { plan == Active or main != Idle or works.keys().exists(i => works.get(i) == Led),
    // 考えている途中なら、そこで終わる。操作に入っていれば、残りの操作は続く（main.ts #pump）
    go({ ...s, plan: if (plan == Active) Paused else plan, calm: true,
      main: if (main == Thinking or FIX_HALT) Idle else main }) }

  // ── メインセッション ──
  /** 利用者の文か、作業の出来事で動く */
  action wakes = all { main == Idle, words > 0, not(calm),
    go({ ...s, main: Thinking, asked: inbox, inbox: false, skipped: false }) }
  action answers = all { main == Thinking, go({ ...s, main: Acting }) }
  action ends = all { main == Acting, go({ ...s, main: Idle }) }

  /** 計画を出す。任せ方と印によっては、承認を待たずに始まる（lead.ts #maySkip） */
  action proposes = {
    val may = all_ and not(skipped) and plan != Paused and (asked or free)
    all { main == Acting,
      if (may) go(begins({ ...s, plan: Active, autos: autos + 1, skipped: true, free: false }))
      else go({ ...s, card: true }) }
  }
  /** 承認された計画の手順を始める */
  action starts(i: int): bool = all { main == Acting, plan == Active, works.get(i) == Free,
    go(leads(begins({ ...s, works: works.set(i, Led) }))) }
  /** 計画なしで始めてよいもの（調査、プロジェクトのフォルダの作業） */
  action scouts(i: int): bool = all { main == Acting, plan != Paused, works.get(i) == Free,
    go(leads(begins({ ...s, works: works.set(i, Led) }))) }
  /** 完了を報告する */
  action finishes = {
    val left = IDS.filter(i => works.get(i) == Led or (FIX_FINISH and works.get(i) == Yours))
    val bad = Set(
      if (IDS.exists(i => works.get(i).in(Set(Led, Yours)))) "終わっていない作業があるのに完了" else "",
      if (plan == Paused and not(asked)) "止めた計画が指示なしに終わった" else "").exclude(Set(""))
    all { main == Acting, left == Set(), FIX_PAUSED implies (plan != Paused or asked),
      go({ ...s, plan: if (plan == NoPlan) NoPlan else Ended, broke: broke.union(bad) }) }
  }

  // ── 作業 ──
  action worksEnd(i: int): bool = all { works.get(i) == Led,
    any { go({ ...s, works: works.set(i, Over) }),
          // 元に戻せない変更があるかもしれない時などは、任せるのをやめて、利用者が決める（checks.ts）
          go({ ...s, works: works.set(i, Yours) }) } }

  action step = any {
    says, approves, resumes, stopsAll, wakes, answers, ends, proposes, finishes,
    nondet i = IDS.oneOf() any { opens(i), closes(i), starts(i), scouts(i), worksEnd(i) },
  }

  // ── 守るべき性質 ──
  /** R1 承認なしで始まる計画は、利用者の指示1回につき1つまで */
  val oneAutoPerWord = autos <= words
  /** R2 「計画だけ確認する」なら、承認なしで計画が始まることはない */
  val noAutoUnlessAll = all_ or autos == 0
  /** R3 すべて停止した後は、利用者が何かするまで、新しい計画も作業も始まらない */
  val stopHolds = not("止めた後に始まった".in(broke))
  /** R4 終わっていない作業が残っている間は、依頼の完了を報告できない */
  val finishMeansOver = not("終わっていない作業があるのに完了".in(broke))
  /** R5 止めた計画は、利用者の指示なしに終わったことにならない */
  val pausedStays = not("止めた計画が指示なしに終わった".in(broke))

  // 確かめ用: わざと破れるはずの性質。破れれば、モデルがその状態まで動けている（何も起きないモデルではない）
  val sawAllOver = not(IDS.forall(i => works.get(i) == Over))
  val sawAuto = autos == 0
}
module requests_before { import requests(FIX_FINISH = false, FIX_HALT = false, FIX_PAUSED = false).* }
module requests_now { import requests(FIX_FINISH = true, FIX_HALT = true, FIX_PAUSED = true).* }
