// エージェントの選び直し: 会話の途中でエージェントを変えた時に、選んだエージェントの指示で応答するか。
// Kiroは、会話のままエージェントを切り替えられる。Claude Codeは、初めの文を渡した後は、エージェントの指示を入れ替えられない
// （本物の2.1.358で確かめた。モデルだけが変わり、初めの指示が残る）。2.57から、その時は、記録を引き継いだ新しい会話で進める。
// 2.59から、Claude Codeのhooksを使うかも同じ扱い。始める時にしか決められないので、設定を変えた後の応答は、新しい会話で進める。
// 2.60から、Kiroのhooks、裏で続けること、コードの索引の設定も同じ。どれも始める時にしか決められない。3つをまとめて、1つの設定（want）で表す。
// 元にした仕様: features/ の「Claude Codeで使える設定」「Claude Codeのhooks」「エージェントとスキル」「コードの索引」「裏で動くコマンド」、docs/projects.md の「エージェントを選ぶ」。
// 細かい順番は actors.ts の tune と outgrown と reset、main.ts #mainActor、tasks.ts #taskActor と #runTask、claude/link.ts become。
// 作業は、1回の実行の中で、同じ会話に続けて文を渡すことがある（読まれなかった指示と、「すぐに渡す」で止めた後の指示）。
// 2.59までは、そこでは選び直しを見ていなかった。Claude Codeは指定し直しを断るので、作業が止まり、hooksは前の設定のまま動いた。
// 利用者が「会話を今まとめる」を押すと、次の文は、まとめ終わるまで待つ（actors.ts の pack と packed、converse）。
// 2.59.1までは、会話を続けるか始め直すかを決めた後で待っていた。待つ間に選び直すと、同じように止まり、hooksは前の設定のまま動いた。
module agents {
  // trueが今の仕様。falseは、途中で変えても同じ会話に指定し直すだけの形
  const FIX_ONCE: bool
  // trueが今の仕様。falseは、hooksの設定を変えても、動いている会話をそのまま使う形
  const FIX_HOOKS: bool
  // trueが今の仕様。falseは、同じ実行の中の続きの応答では、選び直しとhooksの設定を見ない形
  const FIX_MORE: bool
  // trueが今の仕様。falseは、会話を続けると決めた後で、まとめ終わるのを待つ形
  const FIX_PACK: bool
  // trueが今の仕様。falseは、Kiroでは、設定を変えても、動いている会話をそのまま使う形（2.59まで）
  const FIX_KIRO: bool

  type Tool = Kiro | Claude
  type Agent = Standard | A | B
  pure val AGENTS = Set(Standard, A, B)

  var tool: Tool
  var chosen: Agent        // 利用者が選んでいるエージェント
  var live: bool           // 会話がある
  var begun: bool          // その会話に、文を渡したことがある
  var holds: Agent         // その会話が従っている、エージェントの指示
  var cast: Agent          // このアプリが、その会話に指定したと覚えているエージェント
  var handed: bool         // 記録用: 新しい会話に、これまでの記録を渡した
  var recast: bool         // 記録用: エージェントを変えたために、会話を始め直したことがある
  var wrong: bool          // 選んだものと違うエージェントの指示で応答した
  var lost: bool           // 記録を渡さずに、会話を始め直した
  var needless: bool       // 始め直さなくてよいのに、始め直した
  var want: bool           // 始める時にしか決められない設定（hooksなど）。初めはオフ
  var runs: bool           // その会話を、オンの形で始めた
  var stale: bool          // 設定と違うhooksの状態で、Claude Codeが応答した
  var behind: bool         // 設定と違う形のまま、Kiroが応答した
  var refused: bool        // 選び直しただけなのに、応答できずに停止した
  var packing: bool        // 利用者の求めで、会話をまとめている途中
  var waiting: bool        // 会話を続けると決めた応答が、まとめ終わるのを待っている

  action init = all { nondet t = Set(Kiro, Claude).oneOf() tool' = t, chosen' = Standard, live' = false, begun' = false,
    holds' = Standard, cast' = Standard, handed' = false, recast' = false, wrong' = false, lost' = false, needless' = false,
    want' = false, runs' = false, stale' = false, behind' = false, refused' = false,
    packing' = false, waiting' = false }

  /** 利用者が、エージェントを選び直す。会話は、そのまま */
  action pick(a: Agent): bool = all { a != chosen, chosen' = a, tool' = tool, live' = live, begun' = begun, holds' = holds,
    cast' = cast, handed' = handed, recast' = recast, wrong' = wrong, lost' = lost, needless' = needless,
    want' = want, runs' = runs, stale' = stale, behind' = behind, refused' = refused, packing' = packing, waiting' = waiting }

  /** 利用者が、アプリ設定で、hooksなどを使うかを変える。会話は、そのまま */
  action toggle = all { want' = not(want), runs' = runs, stale' = stale, behind' = behind, chosen' = chosen, tool' = tool, live' = live, begun' = begun,
    holds' = holds, cast' = cast, handed' = handed, recast' = recast, wrong' = wrong, lost' = lost, needless' = needless,
    refused' = refused, packing' = packing, waiting' = waiting }

  /** 途中では変えられないツールで、指定したものと、選んだものが違う（outgrown） */
  val outgrown = FIX_ONCE and tool == Claude and live and begun and cast != chosen
  /** hooksの設定が、会話を始めた時と違う（reset） */
  val rehooked = FIX_HOOKS and (tool == Claude or FIX_KIRO) and live and runs != want

  /** 応答1回。会話がなければ始める。始め直す時は、記録を渡す。looksは、選び直しとhooksの設定を見るか */
  action reply(looks: bool): bool = {
    val og = looks and outgrown
    val rh = looks and rehooked
    val fresh = not(live) or og or rh
    val hooks = if (fresh) want else runs
    // 文を渡した後のClaude Codeに、別のエージェントを指定し直そうとすると、つなぎが断り、理由を出して止まる（link.ts become）
    val refuse = not(fresh) and FIX_ONCE and tool == Claude and begun and cast != chosen
    // 新しい会話と、Kiroの会話は、指定したエージェントの指示に従う。文を渡した後のClaude Codeは、初めの指示のまま
    val after = if (fresh or tool == Kiro or not(begun)) chosen else holds
    if (refuse) all {
      live' = false, begun' = false, holds' = Standard, cast' = Standard, handed' = false, runs' = false, refused' = true,
      recast' = recast, wrong' = wrong, lost' = lost, needless' = needless, want' = want, stale' = stale, behind' = behind, tool' = tool, chosen' = chosen,
    } else all {
      live' = true, begun' = true, holds' = after, cast' = chosen,
      handed' = (fresh and live),
      recast' = (recast or og),
      wrong' = (wrong or after != chosen),
      lost' = lost,
      needless' = (needless or (og and cast == chosen) or (rh and runs == want)),
      want' = want, runs' = hooks, stale' = (stale or (tool == Claude and hooks != want)),
      behind' = (behind or (tool == Kiro and hooks != want)),
      tool' = tool, chosen' = chosen, refused' = refused,
    }
  }
  /** 利用者が「会話を今まとめる」を押す。応答の途中では、断る */
  action pack = all { live, begun, not(packing), not(waiting), packing' = true, waiting' = waiting, tool' = tool, chosen' = chosen,
    live' = live, begun' = begun, holds' = holds, cast' = cast, handed' = handed, recast' = recast, wrong' = wrong, lost' = lost,
    needless' = needless, want' = want, runs' = runs, stale' = stale, behind' = behind, refused' = refused }
  /** まとめ終わる */
  action packed = all { packing, packing' = false, waiting' = waiting, tool' = tool, chosen' = chosen,
    live' = live, begun' = begun, holds' = holds, cast' = cast, handed' = handed, recast' = recast, wrong' = wrong, lost' = lost,
    needless' = needless, want' = want, runs' = runs, stale' = stale, behind' = behind, refused' = refused }

  /**
   * 作業を始めるか、再開した時と、メインセッションの応答。いつも、選び直しとhooksの設定を見る。
   * まとめている途中なら、今は、終わるまで待ってから見る。前は、先に見て、続けると決めたら、その後で待った
   */
  action turn = all { not(waiting),
    if (packing and not(FIX_PACK))
      if (outgrown or rehooked) all { reply(true), packing' = false, waiting' = false }
      else all { waiting' = true, packing' = packing, tool' = tool, chosen' = chosen, live' = live, begun' = begun, holds' = holds,
        cast' = cast, handed' = handed, recast' = recast, wrong' = wrong, lost' = lost, needless' = needless, want' = want,
        runs' = runs, stale' = stale, behind' = behind, refused' = refused }
    else all { not(packing), reply(true), packing' = false, waiting' = false } }
  /** 待っていた応答が、まとめ終わった後に進む。続けると決めた時のまま、選び直しとhooksの設定を見ない */
  action finish = all { waiting, not(packing), reply(false), packing' = false, waiting' = false }
  /** 同じ実行の中の、続きの応答。読まれなかった指示か、止めて渡す指示を、今の会話に渡す */
  action more = all { live, begun, not(packing), not(waiting), reply(FIX_MORE), packing' = false, waiting' = false }

  /** 会話が終わる。アプリを起動し直した時や、止めた時 */
  action ends = all { live, live' = false, begun' = false, holds' = Standard, cast' = Standard, handed' = false,
    tool' = tool, chosen' = chosen, recast' = recast, wrong' = wrong, lost' = lost, needless' = needless,
    want' = want, runs' = false, stale' = stale, behind' = behind, refused' = refused, packing' = false, waiting' = false }

  action step = any { nondet a = AGENTS.oneOf() pick(a), toggle, turn, more, ends, pack, packed, finish }

  /** S1 応答は、いつも、選んだエージェントの指示で進む */
  val rightAgent = not(wrong)
  /** S2 Kiroでは、エージェントを変えても、会話を始め直さない */
  val kiroKeepsTalk = (tool == Kiro) implies not(recast)
  /** S3 エージェントを変えていなければ、始め直さない */
  val neverNeedless = not(needless)
  /** S4 Claude Codeは、いつも、設定どおりのhooksの状態で応答する。オフにした後で、hooksが動き続けない */
  val hooksFollow = not(stale)
  /** S4の続き Kiroも、いつも、設定どおりの形で応答する */
  val kiroFollows = not(behind)
  /** S5 エージェントを選び直しただけで、応答できずに停止しない */
  val neverRefused = not(refused)
  // 確かめ用: わざと破れるはずの性質。Claude Codeで、始め直しが起きること
  val sawRecast = not(recast)
  // 確かめ用: 始め直した後の会話も、まとめられること
  val sawPacked = not(recast and packing)
}
module agents_before { import agents(FIX_ONCE = false, FIX_HOOKS = false, FIX_MORE = false, FIX_PACK = false, FIX_KIRO = false).* }
// 続きの応答で、選び直しとhooksの設定を見ない形。neverRefusedとhooksFollowが破れるはず
module agents_more { import agents(FIX_ONCE = true, FIX_HOOKS = true, FIX_MORE = false, FIX_PACK = true, FIX_KIRO = true).* }
// 会話を続けると決めた後で、まとめ終わるのを待つ形。待つ間に選び直すと、neverRefusedとhooksFollowが破れるはず
module agents_pack { import agents(FIX_ONCE = true, FIX_HOOKS = true, FIX_MORE = true, FIX_PACK = false, FIX_KIRO = true).* }
// Kiroでは、設定を変えても、動いている会話をそのまま使う形。kiroFollowsだけが破れるはず
module agents_kiro { import agents(FIX_ONCE = true, FIX_HOOKS = true, FIX_MORE = true, FIX_PACK = true, FIX_KIRO = false).* }
module agents_now { import agents(FIX_ONCE = true, FIX_HOOKS = true, FIX_MORE = true, FIX_PACK = true, FIX_KIRO = true).* }
