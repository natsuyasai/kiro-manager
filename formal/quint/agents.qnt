// エージェントの選び直し: 会話の途中でエージェントを変えた時に、選んだエージェントの指示で応答するか。
// Kiroは、会話のままエージェントを切り替えられる。Claude Codeは、初めの文を渡した後は、エージェントの指示を入れ替えられない
// （本物の2.1.358で確かめた。モデルだけが変わり、初めの指示が残る）。2.57から、その時は、記録を引き継いだ新しい会話で進める。
// 元にした仕様: features/ の「Claude Codeで使える設定」「エージェントとスキル」、docs/projects.md の「エージェントを選ぶ」。
// 細かい順番は actors.ts の tune と outgrown、main.ts #mainActor、tasks.ts #taskActor、claude/link.ts become。
module agents {
  // trueが今の仕様。falseは、途中で変えても同じ会話に指定し直すだけの形
  const FIX_ONCE: bool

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
  var recasts: int         // 記録用: エージェントを変えたために、会話を始め直した数
  var wrong: bool          // 選んだものと違うエージェントの指示で応答した
  var lost: bool           // 記録を渡さずに、会話を始め直した
  var needless: bool       // 始め直さなくてよいのに、始め直した

  action init = all { nondet t = Set(Kiro, Claude).oneOf() tool' = t, chosen' = Standard, live' = false, begun' = false,
    holds' = Standard, cast' = Standard, handed' = false, recasts' = 0, wrong' = false, lost' = false, needless' = false }

  /** 利用者が、エージェントを選び直す。会話は、そのまま */
  action pick(a: Agent): bool = all { a != chosen, chosen' = a, tool' = tool, live' = live, begun' = begun, holds' = holds,
    cast' = cast, handed' = handed, recasts' = recasts, wrong' = wrong, lost' = lost, needless' = needless }

  /** 途中では変えられないツールで、指定したものと、選んだものが違う（outgrown） */
  val outgrown = FIX_ONCE and tool == Claude and live and begun and cast != chosen

  /** 応答1回。会話がなければ始める。始め直す時は、記録を渡す */
  action turn = {
    val fresh = not(live) or outgrown
    // 新しい会話と、Kiroの会話は、指定したエージェントの指示に従う。文を渡した後のClaude Codeは、初めの指示のまま
    val after = if (fresh or tool == Kiro or not(begun)) chosen else holds
    all {
      live' = true, begun' = true, holds' = after, cast' = chosen,
      handed' = (fresh and live),
      recasts' = if (outgrown) recasts + 1 else recasts,
      wrong' = (wrong or after != chosen),
      lost' = lost,
      needless' = (needless or (outgrown and cast == chosen)),
      tool' = tool, chosen' = chosen,
    }
  }

  /** 会話が終わる。アプリを起動し直した時や、止めた時 */
  action ends = all { live, live' = false, begun' = false, holds' = Standard, cast' = Standard, handed' = false,
    tool' = tool, chosen' = chosen, recasts' = recasts, wrong' = wrong, lost' = lost, needless' = needless }

  action step = any { nondet a = AGENTS.oneOf() pick(a), turn, ends }

  /** S1 応答は、いつも、選んだエージェントの指示で進む */
  val rightAgent = not(wrong)
  /** S2 Kiroでは、エージェントを変えても、会話を始め直さない */
  val kiroKeepsTalk = (tool == Kiro) implies (recasts == 0)
  /** S3 エージェントを変えていなければ、始め直さない */
  val neverNeedless = not(needless)
  // 確かめ用: わざと破れるはずの性質。Claude Codeで、始め直しが起きること
  val sawRecast = recasts == 0
}
module agents_before { import agents(FIX_ONCE = false).* }
module agents_now { import agents(FIX_ONCE = true).* }
