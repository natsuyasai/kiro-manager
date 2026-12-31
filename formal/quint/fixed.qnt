// アプリが入れる部分の書き換え: 続いているメインセッションが、どの版の文を渡されているか。書き換えの相談も含む。
// 元にした仕様: features/ の「セッションへの指示」「指示の書き換えの相談」、docs/projects.md の「アプリが入れる部分を書き換える（変更は非推奨）」。
// 細かい順番は main.ts の #mainActor と #rewritten、actors.ts の ruleFor、guides.ts の setFixed、askFixed、closeFixed。
// 文の中身は見ない。版の番号だけを比べる（0が初めの内容）。任せ方は、計画で進めるか、1つずつ確認するかの2つ。
// アプリの決まりと返答の書き方は、任せ方ごとに別の文。会話に渡すのは、その時の任せ方の分だけ。
module fixed {
  // trueが今の仕様。falseは、渡したアプリの決まりを、最後に見た任せ方の分しか覚えていない形（2.59まで）
  const FIX_PACES: bool
  // trueが今の仕様。falseは、相談のツールを、プロジェクトごとの同じ名前で動かす形（2.59まで）。やめた相談の片付けが、名前で止める
  const FIX_OWN: bool

  pure val VERSIONS = Set(0, 1)
  pure val PACES = Set(true, false)   // trueが、計画で進める
  pure val NEVER = -1                 // その任せ方の文は、まだ渡していない

  // 利用者の設定
  var lead: bool             // 今の任せ方
  var role: int              // 役割の説明の、今の版
  var rules: bool -> int     // アプリの決まりの、今の版
  var reply: bool -> int     // 返答の書き方の、今の版
  // メインセッションの会話
  var live: bool
  var hasRole: int           // 会話が持っている版
  var hasRules: bool -> int
  var hasReply: bool -> int
  // アプリの覚え
  var toldRole: int
  var told: bool -> int      // 任せ方ごとの、渡したことにしているアプリの決まり
  var toldAt: bool           // 直す前の形だけが使う。最後に見た任せ方
  var taught: (bool, int)    // 全文を渡してある、返答の書き方
  // 記録用
  var settled: bool          // 最後のメッセージの後に、設定を変えていない
  var twice: bool            // 会話が持っているのと同じ役割と決まりを、もう一度渡した
  // 書き換えの相談
  type Talk = NoTalk | Thinking | Ready | Failed
  var talk: Talk
  var adviser: bool          // 相談のツールが動いている
  var plan: bool             // 使える案がある
  var late: bool             // やめた相談の返事が、まだ届いていない
  var saved: bool            // 利用者が、保存したことがある
  var killed: bool           // 記録用: やめた相談の片付けが、次の相談のツールを止めた

  action init = all {
    nondet l = PACES.oneOf() lead' = l,
    role' = 0, rules' = PACES.mapBy(_ => 0), reply' = PACES.mapBy(_ => 0),
    live' = false, hasRole' = NEVER, hasRules' = PACES.mapBy(_ => NEVER), hasReply' = PACES.mapBy(_ => NEVER),
    toldRole' = NEVER, told' = PACES.mapBy(_ => NEVER), toldAt' = true, taught' = (true, NEVER),
    settled' = false, twice' = false,
    talk' = NoTalk, adviser' = false, plan' = false, late' = false, saved' = false, killed' = false,
  }

  action keepSet = all { lead' = lead, role' = role, rules' = rules, reply' = reply, saved' = saved }
  action keepChat = all { live' = live, hasRole' = hasRole, hasRules' = hasRules, hasReply' = hasReply,
    toldRole' = toldRole, told' = told, toldAt' = toldAt, taught' = taught, twice' = twice }
  action keepTalk = all { talk' = talk, adviser' = adviser, plan' = plan, late' = late, killed' = killed }

  /** 利用者が、1つの部分を保存する（setFixed）。初めの内容に戻すのは、0にすること。相談の案を欄に入れて保存するのも、これ */
  action savesRole(v: int): bool = all { v != role, role' = v, saved' = true,
    lead' = lead, rules' = rules, reply' = reply, settled' = false, keepChat, keepTalk }
  action savesRules(p: bool, v: int): bool = all { v != rules.get(p), rules' = rules.set(p, v), saved' = true,
    lead' = lead, role' = role, reply' = reply, settled' = false, keepChat, keepTalk }
  action savesReply(p: bool, v: int): bool = all { v != reply.get(p), reply' = reply.set(p, v), saved' = true,
    lead' = lead, role' = role, rules' = rules, settled' = false, keepChat, keepTalk }

  /** 任せ方が変わる。利用者が変えた時と、1つずつ確認するにした後で、進行中の計画が終わった時 */
  action paces = all { lead' = not(lead), role' = role, rules' = rules, reply' = reply, saved' = saved,
    settled' = false, keepChat, keepTalk }

  /** メッセージを渡す（#mainActor と converse）。会話がなければ、今の文で始める */
  action message = all {
    settled' = true, keepSet, keepTalk, live' = true,
    if (not(live)) all {
      hasRole' = role, hasRules' = PACES.mapBy(p => if (p == lead) rules.get(p) else NEVER),
      hasReply' = PACES.mapBy(p => if (p == lead) reply.get(p) else NEVER),
      toldRole' = role, told' = PACES.mapBy(p => if (p == lead) rules.get(p) else NEVER), toldAt' = lead,
      taught' = (lead, reply.get(lead)), twice' = twice,
    } else all {
      val known = if (FIX_PACES) told.get(lead) != NEVER else toldAt == lead
      val rewritten = toldRole != role or (known and told.get(lead) != rules.get(lead))
      all {
        hasRole' = if (rewritten) role else hasRole,
        hasRules' = if (rewritten) hasRules.set(lead, rules.get(lead)) else hasRules,
        twice' = (twice or (rewritten and hasRole == role and hasRules.get(lead) == rules.get(lead))),
        toldRole' = role,
        // 直す前は、前の任せ方の分を忘れる
        told' = if (FIX_PACES) told.set(lead, rules.get(lead))
          else PACES.mapBy(p => if (p == lead) rules.get(p) else NEVER),
        toldAt' = lead,
      },
      // 返答の書き方は、任せ方か文が変わっていれば、全文を渡し直す（ruleFor）
      hasReply' = if (taught == (lead, reply.get(lead))) hasReply else hasReply.set(lead, reply.get(lead)),
      taught' = (lead, reply.get(lead)),
    },
  }

  /**
   * 会話が終わる。停止、会話が長くなった時の引き継ぎ、ツールの切り替え、エージェントの選び直し。
   * 次のメッセージで、記録を引き継いだ新しい会話を始める。アプリの覚えは、会話ごとなので、新しい会話には使わない
   */
  action renews = all { live, live' = false, hasRole' = NEVER, hasRules' = PACES.mapBy(_ => NEVER),
    hasReply' = PACES.mapBy(_ => NEVER), toldRole' = toldRole, told' = told, toldAt' = toldAt, taught' = taught,
    twice' = twice, settled' = settled, keepSet, keepTalk }

  /** アプリを起動し直す。設定は残り、会話と相談は残らない */
  action restarts = all { live' = false, hasRole' = NEVER, hasRules' = PACES.mapBy(_ => NEVER),
    hasReply' = PACES.mapBy(_ => NEVER), toldRole' = NEVER, told' = PACES.mapBy(_ => NEVER), toldAt' = true,
    taught' = (true, NEVER), twice' = twice, settled' = settled, keepSet,
    talk' = NoTalk, adviser' = false, plan' = false, late' = false, killed' = killed }

  // ── 書き換えの相談 ──
  /** 相談する。返事を待っている間は、次を送れない。続きの相談では、前の案を残す */
  action asks = all { talk != Thinking, talk' = Thinking, adviser' = true, plan' = plan, late' = late, killed' = killed,
    settled' = settled, keepSet, keepChat }
  /** 返事が届く。案があるか、聞き返しか、読み取れないか。どれも、設定は変えない */
  action answers = all { talk == Thinking, adviser' = false, late' = late, killed' = killed, settled' = settled, keepSet, keepChat,
    any {
      all { talk' = Ready, plan' = true },
      all { talk' = Ready, plan' = plan },
      all { talk' = Failed, plan' = false },
    } }
  /** 相談を終える。待っている途中なら、ツールを止める。やめた相談の片付けは、後から動く */
  action closes = all { talk != NoTalk, talk' = NoTalk, adviser' = false, plan' = false, killed' = killed,
    late' = (late or talk == Thinking), settled' = settled, keepSet, keepChat }
  /**
   * やめた相談の片付けが動く。相談の番号が違うので、返事は残さない。自分のツールを止める。
   * 直す前は、プロジェクトの名前で止めるので、すぐ後に始めた次の相談のツールが止まり、その相談が失敗で終わる
   */
  action lateAnswer = all { late, late' = false, settled' = settled, keepSet, keepChat,
    if (not(FIX_OWN) and talk == Thinking) all { talk' = Failed, adviser' = false, plan' = false, killed' = true }
    else all { talk' = talk, adviser' = adviser, plan' = plan, killed' = killed } }

  action step = any {
    message, paces, renews, restarts, asks, answers, closes, lateAnswer,
    nondet v = VERSIONS.oneOf() savesRole(v),
    nondet v = VERSIONS.oneOf() nondet p = PACES.oneOf() any { savesRules(p, v), savesReply(p, v) },
  }

  /** F1 メッセージを渡した後の会話は、今の役割の説明と、渡したことのある任せ方のアプリの決まりの、今の版を持っている */
  val rightRules = (live and settled) implies
    (hasRole == role and (hasRules.get(lead) == NEVER or hasRules.get(lead) == rules.get(lead)))
  /** F2 返答の書き方は、今の任せ方の、今の版 */
  val rightReply = (live and settled) implies hasReply.get(lead) == reply.get(lead)
  /** F3 会話が持っているのと同じ役割と決まりを、もう一度は渡さない */
  val onlyOnce = not(twice)
  /** F4 保存するまで、どの部分も初めの内容のまま。相談の案は、何も変えない */
  val onlyUserSaves = saved or (role == 0 and PACES.forall(p => rules.get(p) == 0 and reply.get(p) == 0))
  /** F5 相談のツールが動いているのは、返事を待っている間だけ。相談がなければ、案もない */
  val noOrphan = (adviser implies talk == Thinking) and (talk == NoTalk implies not(plan))

  /** F6 相談は、自分の返事が届くか、利用者が終えるまで、止められない */
  val ownEnd = not(killed)

  // 確かめ用: わざと破れるはずの性質。続いている会話に、書き換えた決まりが渡ること
  val sawRewrite = not(live and settled and hasRules.get(true) == 1 and told.get(false) == 1)
}
module fixed_before { import fixed(FIX_PACES = false, FIX_OWN = false).* }
module fixed_now { import fixed(FIX_PACES = true, FIX_OWN = true).* }
