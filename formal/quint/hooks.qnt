// Claude Codeのhooks: アプリ設定の切り替えと、動いている会話、hooksに変えられた操作、設定のフォルダの守り。
// hooksは、会話を始める時にしか決められない（--settings の disableAllHooks）。設定を変えた後は、記録を引き継いだ新しい会話で進める。
// hooksは、応答の時だけでなく、会話をまとめる時にも動く。直す前（2.59.0）は、オフにした後でも、前の会話のまま、まとめられた。
// hooksは、このアプリが許可した操作を、別の内容に変えられる。そのまま実行されると止められないので、実行の後で記録する。
// ただし、Claude Codeの設定の確認のルールに当たると、変えた後の内容で、もう一度このアプリに聞いてくる。
// 直す前は、初めの答えを使い回して、変えた後の内容を見ずに通した。今は、その内容で判断し直す。
// 変えたかどうかは、実行の後の知らせ（PostToolUse）でしか分からない。許可した操作が、その知らせの前に止まると
// （停止、止めて渡す、すべて停止、アプリの終了、Claude Codeの終了）、直す前（2.59.1まで）は、何も残らなかった。
// 今は、応答が終わった時に、知らせの届いていない操作を「比べられなかった」と1度だけ記録する。hooksを使わない会話では、記録しない。
// 元にした仕様: features/ の「Claude Codeのhooks」、docs/projects.md の「Claude Codeで進める時」。
// 細かい順番は actors.ts の rehooked と pack、main.ts #mainActor、tasks.ts #taskActor、claude/link.ts の #may と #ran と #unseen、permits.ts swapped、policy.ts（.claude の守り）。
module hooks {
  // trueが今の仕様。falseは、設定を変えた後でも、前の会話のまま、まとめる形
  const FIX_PACK: bool
  // trueが今の仕様。falseは、同じ操作をもう一度聞かれた時に、内容が違っても、初めの答えを使う形
  const FIX_AGAIN: bool
  // trueが今の仕様。falseは、会話が .claude の設定を、確認なしで書き換えられる形（モデルが見つけられることの確かめ）
  const GUARD: bool
  // trueが今の仕様。falseは、実行の後の知らせが届く前に応答が終わった操作を、何も記録しない形
  const FIX_UNSEEN: bool
  // trueが今の仕様。falseは、hooksを使わない会話の操作も、「比べられなかった」と記録する形（直し方が足りない場合）
  const ONLY_HOOKED: bool

  var want: bool      // アプリ設定。初めはオフ
  var live: bool      // 会話がある
  var runs: bool      // その会話を、hooksを使う形で始めた
  var planted: bool   // フォルダの設定に、利用者が確かめていないhooksがある
  var stale: bool     // 設定がオフなのに、hooksが動いた。または、オンなのに、動かない会話で進めた
  var rogue: bool     // 利用者が確かめていないhooksが動いた
  var passed: bool    // このアプリが実行の前に見たのに、断るはずの内容が実行された
  var swaps: int      // 記録用: 変えられた内容を、実行の後で記録した回数
  var again: bool     // 記録用: 変えられた内容で、判断し直したことがある
  var held: bool      // 許可した操作が動いている。実行の後の知らせは、まだ届いていない
  var heldSwap: bool  // その操作を、hooksが別の内容に変えている。このアプリには、まだ分からない
  var open: bool      // hooksを使う会話で許可した操作が、「同じ」「変えられた」「比べられなかった」のどれも分からないまま終わった
  var noise: bool     // hooksを使わない会話の操作に、「比べられなかった」と記録した
  var unseen: bool    // 記録用: 「比べられなかった」と記録したことがある

  action init = all { want' = false, live' = false, runs' = false, planted' = false, stale' = false, rogue' = false,
    passed' = false, swaps' = 0, again' = false, held' = false, heldSwap' = false, open' = false, noise' = false, unseen' = false }

  /** 利用者が、アプリ設定で、hooksを使うかを変える。会話は、そのまま */
  action toggle = all { want' = not(want), live' = live, runs' = runs, planted' = planted, stale' = stale, rogue' = rogue,
    passed' = passed, swaps' = swaps, again' = again, held' = held, heldSwap' = heldSwap, open' = open, noise' = noise, unseen' = unseen }

  /** 会話を始めた時と、設定が違う（rehooked） */
  val rehooked = live and runs != want

  /**
   * 応答1回。会話がなければ始め、設定が変わっていれば始め直す。応答の中で、操作を1つ求める。
   * swap: hooksが、許可した操作を別の内容に変える。bad: 変えた後の内容は、このアプリが断るもの（プッシュなど）。
   * reask: Claude Codeが、変えた後の内容で、もう一度聞いてくる。
   * plant: 操作が、利用者に確認されずに、.claude の設定にhooksを書き足そうとする。守りがあれば、確認なしでは書けない。
   * hang: 許可した操作が、すぐには終わらない。応答は、done か halt で終わる
   */
  action turn(swap: bool, bad: bool, reask: bool, plant: bool, hang: bool): bool = {
    val hooked = if (not(live) or rehooked) want else runs
    val changed = hooked and swap
    // 判断し直せば、断るはずの内容は実行されない
    val judged = changed and reask and FIX_AGAIN
    val ran = changed and not(judged and bad)
    // 断った操作は、動かない。動いている間は、変えられた内容を、まだ記録できない
    val holds = hang and not(judged and bad)
    all {
      not(held),
      held' = holds, heldSwap' = (holds and ran and not(judged)),
      open' = open, noise' = noise, unseen' = unseen,
      live' = true, runs' = hooked, want' = want,
      stale' = (stale or hooked != want),
      rogue' = (rogue or (hooked and planted)),
      passed' = (passed or (changed and reask and bad and ran)),
      // 判断し直していない内容は、実行の後の知らせ（PostToolUse）で記録する
     
      swaps' = (if (ran and not(judged) and not(holds) and swaps < 2) swaps + 1 else swaps),
      again' = (again or judged),
      planted' = (planted or (plant and not(GUARD))),
    }
  }

  /** 動いていた操作が終わり、実行の後の知らせが届く。許可した内容と比べて、違えば記録する */
  action done = all {
    held, held' = false, heldSwap' = false,
    swaps' = (if (heldSwap and swaps < 2) swaps + 1 else swaps),
    open' = open, noise' = noise, unseen' = unseen,
    want' = want, live' = live, runs' = runs, planted' = planted, stale' = stale, rogue' = rogue, passed' = passed, again' = again,
  }

  /**
   * 操作が動いている間に、応答が終わる。実行の後の知らせは、届かない。
   * quit: 会話ごと終わる（停止、すべて停止、アプリの終了、Claude Codeの終了）。そうでなければ、応答だけを止める（止めて渡す）。
   * 今は、応答が終わった時に、知らせの届いていない操作を、hooksを使う会話でだけ「比べられなかった」と記録して、覚えを消す
   */
  action halt(quit: bool): bool = {
    val notes = FIX_UNSEEN and (runs or not(ONLY_HOOKED))
    all {
      held, held' = false, heldSwap' = false,
      open' = (open or (runs and not(notes))),
      noise' = (noise or (notes and not(runs))),
      unseen' = (unseen or notes),
      live' = (live and not(quit)), runs' = (runs and not(quit)),
      want' = want, planted' = planted, stale' = stale, rogue' = rogue, passed' = passed, swaps' = swaps, again' = again,
    }
  }

  /** 会話を今まとめる。同じ会話のまま進む。今は、設定が変わっていれば断る */
  action pack = all {
    live, not(held),
    held' = held, heldSwap' = heldSwap, open' = open, noise' = noise, unseen' = unseen,
    not(FIX_PACK and rehooked),
    stale' = (stale or runs != want),
    rogue' = (rogue or (runs and planted)),
    live' = live, runs' = runs, want' = want, planted' = planted, passed' = passed, swaps' = swaps, again' = again,
  }

  /** 会話が終わる。止めた時や、アプリを起動し直した時。設定は残る */
  action ends = all { live, not(held), live' = false, runs' = false, want' = want, planted' = planted, stale' = stale, rogue' = rogue,
    passed' = passed, swaps' = swaps, again' = again, held' = held, heldSwap' = heldSwap, open' = open, noise' = noise, unseen' = unseen }

  action step = any {
    toggle, pack, ends, done,
    nondet quit = Set(true, false).oneOf()
    halt(quit),
    nondet swap = Set(true, false).oneOf()
    nondet bad = Set(true, false).oneOf()
    nondet reask = Set(true, false).oneOf()
    nondet plant = Set(true, false).oneOf()
    nondet hang = Set(true, false).oneOf()
    turn(swap, bad, reask, plant, hang),
  }

  /** H1 hooksは、いつも設定どおり。オフにした後は、応答でも、会話をまとめる時でも動かない */
  val hooksFollow = not(stale)
  /** H2 このアプリが実行の前に見た内容は、断るはずなら実行されない */
  val seenIsJudged = not(passed)
  /** H3 会話が確認なしで書き足したhooksは、動かない */
  val noRogueHook = not(rogue)
  /** H4 hooksを使う会話で許可した操作は、「同じ」「変えられた」「比べられなかった」のどれかが分かって終わる */
  val everyRunNoted = not(open)
  /** H5 「比べられなかった」の記録は、hooksを使わない会話では残さない */
  val unseenOnlyHooked = not(noise)
  // 確かめ用: わざと破れるはずの性質
  val sawSwap = swaps < 2
  val sawAgain = not(again)
  val sawUnseen = not(unseen)
}
module hooks_before { import hooks(FIX_PACK = false, FIX_AGAIN = false, GUARD = true, FIX_UNSEEN = false, ONLY_HOOKED = true).* }
module hooks_open { import hooks(FIX_PACK = true, FIX_AGAIN = true, GUARD = false, FIX_UNSEEN = true, ONLY_HOOKED = true).* }
// 実行の後の知らせが届く前に応答が終わった操作を、記録しない形。everyRunNotedだけが破れるはず
module hooks_unseen { import hooks(FIX_PACK = true, FIX_AGAIN = true, GUARD = true, FIX_UNSEEN = false, ONLY_HOOKED = true).* }
// hooksを使わない会話でも記録する形。unseenOnlyHookedだけが破れるはず
module hooks_naive { import hooks(FIX_PACK = true, FIX_AGAIN = true, GUARD = true, FIX_UNSEEN = true, ONLY_HOOKED = false).* }
module hooks_now { import hooks(FIX_PACK = true, FIX_AGAIN = true, GUARD = true, FIX_UNSEEN = true, ONLY_HOOKED = true).* }
