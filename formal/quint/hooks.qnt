// Claude Codeのhooks: アプリ設定の切り替えと、動いている会話、hooksに変えられた操作、設定のフォルダの守り。
// hooksは、会話を始める時にしか決められない（--settings の disableAllHooks）。設定を変えた後は、記録を引き継いだ新しい会話で進める。
// hooksは、応答の時だけでなく、会話をまとめる時にも動く。直す前（2.59.0）は、オフにした後でも、前の会話のまま、まとめられた。
// hooksは、このアプリが許可した操作を、別の内容に変えられる。そのまま実行されると止められないので、実行の後で記録する。
// ただし、Claude Codeの設定の確認のルールに当たると、変えた後の内容で、もう一度このアプリに聞いてくる。
// 直す前は、初めの答えを使い回して、変えた後の内容を見ずに通した。今は、その内容で判断し直す。
// 元にした仕様: features/ の「Claude Codeのhooks」、docs/projects.md の「Claude Codeで進める時」。
// 細かい順番は actors.ts の rehooked と pack、main.ts #mainActor、tasks.ts #taskActor、claude/link.ts の #may と #ran、policy.ts（.claude の守り）。
module hooks {
  // trueが今の仕様。falseは、設定を変えた後でも、前の会話のまま、まとめる形
  const FIX_PACK: bool
  // trueが今の仕様。falseは、同じ操作をもう一度聞かれた時に、内容が違っても、初めの答えを使う形
  const FIX_AGAIN: bool
  // trueが今の仕様。falseは、会話が .claude の設定を、確認なしで書き換えられる形（モデルが見つけられることの確かめ）
  const GUARD: bool

  var want: bool      // アプリ設定。初めはオフ
  var live: bool      // 会話がある
  var runs: bool      // その会話を、hooksを使う形で始めた
  var planted: bool   // フォルダの設定に、利用者が確かめていないhooksがある
  var stale: bool     // 設定がオフなのに、hooksが動いた。または、オンなのに、動かない会話で進めた
  var rogue: bool     // 利用者が確かめていないhooksが動いた
  var passed: bool    // このアプリが実行の前に見たのに、断るはずの内容が実行された
  var swaps: int      // 記録用: 変えられた内容を、実行の後で記録した回数
  var again: bool     // 記録用: 変えられた内容で、判断し直したことがある

  action init = all { want' = false, live' = false, runs' = false, planted' = false, stale' = false, rogue' = false,
    passed' = false, swaps' = 0, again' = false }

  /** 利用者が、アプリ設定で、hooksを使うかを変える。会話は、そのまま */
  action toggle = all { want' = not(want), live' = live, runs' = runs, planted' = planted, stale' = stale, rogue' = rogue,
    passed' = passed, swaps' = swaps, again' = again }

  /** 会話を始めた時と、設定が違う（rehooked） */
  val rehooked = live and runs != want

  /**
   * 応答1回。会話がなければ始め、設定が変わっていれば始め直す。応答の中で、操作を1つ求める。
   * swap: hooksが、許可した操作を別の内容に変える。bad: 変えた後の内容は、このアプリが断るもの（プッシュなど）。
   * reask: Claude Codeが、変えた後の内容で、もう一度聞いてくる。
   * plant: 操作が、利用者に確認されずに、.claude の設定にhooksを書き足そうとする。守りがあれば、確認なしでは書けない
   */
  action turn(swap: bool, bad: bool, reask: bool, plant: bool): bool = {
    val hooked = if (not(live) or rehooked) want else runs
    val changed = hooked and swap
    // 判断し直せば、断るはずの内容は実行されない
    val judged = changed and reask and FIX_AGAIN
    val ran = changed and not(judged and bad)
    all {
      live' = true, runs' = hooked, want' = want,
      stale' = (stale or hooked != want),
      rogue' = (rogue or (hooked and planted)),
      passed' = (passed or (changed and reask and bad and ran)),
      // 判断し直していない内容は、実行の後の知らせ（PostToolUse）で記録する
     
      swaps' = (if (ran and not(judged) and swaps < 2) swaps + 1 else swaps),
      again' = (again or judged),
      planted' = (planted or (plant and not(GUARD))),
    }
  }

  /** 会話を今まとめる。同じ会話のまま進む。今は、設定が変わっていれば断る */
  action pack = all {
    live,
    not(FIX_PACK and rehooked),
    stale' = (stale or runs != want),
    rogue' = (rogue or (runs and planted)),
    live' = live, runs' = runs, want' = want, planted' = planted, passed' = passed, swaps' = swaps, again' = again,
  }

  /** 会話が終わる。止めた時や、アプリを起動し直した時。設定は残る */
  action ends = all { live, live' = false, runs' = false, want' = want, planted' = planted, stale' = stale, rogue' = rogue,
    passed' = passed, swaps' = swaps, again' = again }

  action step = any {
    toggle, pack, ends,
    nondet swap = Set(true, false).oneOf()
    nondet bad = Set(true, false).oneOf()
    nondet reask = Set(true, false).oneOf()
    nondet plant = Set(true, false).oneOf()
    turn(swap, bad, reask, plant),
  }

  /** H1 hooksは、いつも設定どおり。オフにした後は、応答でも、会話をまとめる時でも動かない */
  val hooksFollow = not(stale)
  /** H2 このアプリが実行の前に見た内容は、断るはずなら実行されない */
  val seenIsJudged = not(passed)
  /** H3 会話が確認なしで書き足したhooksは、動かない */
  val noRogueHook = not(rogue)
  // 確かめ用: わざと破れるはずの性質
  val sawSwap = swaps < 2
  val sawAgain = not(again)
}
module hooks_before { import hooks(FIX_PACK = false, FIX_AGAIN = false, GUARD = true).* }
module hooks_open { import hooks(FIX_PACK = true, FIX_AGAIN = true, GUARD = false).* }
module hooks_now { import hooks(FIX_PACK = true, FIX_AGAIN = true, GUARD = true).* }
