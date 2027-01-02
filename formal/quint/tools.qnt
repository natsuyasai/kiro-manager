// 使うツールの切り替え: 作業の途中でツールやモデルを変えた時と、起動した時にツールが見つからない時。
// 2.56から、使うツールはアプリ全体で1つ（app）。初期設定で選ぶまでは、前の版と同じように、その所で選んだもの（chosen）で進む。
// 元にした仕様: features/ の「使うツール」、docs/projects.md の「使うツールを選ぶ」。細かい順番は models.ts setTool、setPick、tasks.ts begin、#fit、#taskActor、actors.ts converse、shared/tools.ts toolFor。
module tools {
  // 直した所。trueが今の仕様、falseは直す前
  const FIX_PICK: bool   // 選んだモデルは、そのモデルを選んだツールの会話にだけ使う
  const FIX_FLOW: bool   // ワークフローを使えるかは、会話を始める時のツールで決める
  const FIX_KEEP: bool   // 選んでいなくても、一度使ったツールか、モデルを選んだツールを、選んだものとして残す
  const FIX_OWN: bool    // アプリのツールを変えても残る、選んだモデルは、選んだ時のツールの会話にだけ渡す（2.56）
  const FIX_COPY: bool   // 会話が覚えておくのは、選んだものの写し。falseは、所の記録そのものを覚える形で、後から別のツールの内容に書き換わる（2.59まで）
  const FIX_BACK: bool   // 会話のツールに戻した後は、別のツールで選び直す前に覚えたものを使わない
  const FIX_EACH: bool   // 選んだモデルは、ツールごとに残す。falseは、もう一方のツールで選ぶと消える形（2.59まで）

  type Tool = NoTool | Kiro | Claude
  type Phase = Rest | Preparing | Talking
  pure val TOOLS = Set(Kiro, Claude)

  var app: Tool             // アプリ設定で選んだツール。初期設定で選ぶまではNoTool
  var chosen: Tool          // 2.55までの記録にある、その所で選んだツール。appを選んだ後は使わない
  var here: Set[Tool]       // このPCで見つかったツール
  var picks: Set[Tool]      // モデルを選んであるツール。2.59までは、多くても1つ
  var erased: bool          // 記録用: もう一方のツールで選んだために、選んであったものが消えた
  var phase: Phase
  var flow: bool            // ワークフローで進める作業
  var actor: Tool           // 今の会話のツール
  var last: Tool            // 記録用: 前に会話を進めたツール
  var said: bool            // 記録用: その後に、利用者がツールを変えた
  var holds: bool           // 今の会話が、そのツールで選んだものを覚えている（models.ts chosen の last）
  var badPick: bool
  var stale: bool           // 記録用: 画面では選んでいないのに、前に覚えたもので応答した
  var badFlow: bool
  var silent: bool

  pure def toolFor(c: Tool, h: Set[Tool]): Tool =
    if (c != NoTool) c else if (Kiro.in(h)) Kiro else Claude
  val now = if (app != NoTool) app else toolFor(chosen, here)

  action init = all { app' = NoTool, chosen' = NoTool, nondet h = TOOLS.powerset().exclude(Set(Set())).oneOf() here' = h, picks' = Set(), erased' = false,
    phase' = Rest, nondet f = Set(true, false).oneOf() flow' = f, actor' = NoTool, last' = NoTool, said' = false, holds' = false, stale' = false,
    badPick' = false, badFlow' = false, silent' = false }
  action marks = all { erased' = erased, badPick' = badPick, badFlow' = badFlow, silent' = silent, holds' = holds, stale' = stale }
  // 応答の初めに、選んだものを決める（actors.ts tune、models.ts chosen）。aは会話のツール、hは、それまでに覚えていたか
  def mine(a: Tool): bool = a.in(picks)
  def keeps(a: Tool, h: bool): bool = if (mine(a)) true else if (FIX_BACK and now == a) false else h
  /** 覚えていたのが記録そのものなら、今の記録にある、別のツールで選んだものが渡る */
  def leaks(a: Tool, h: bool): bool = not(mine(a)) and keeps(a, h) and not(FIX_COPY) and picks != Set()
  /** 会話のツールに戻した後で、画面には出ない、前に覚えたものを使う */
  def olds(a: Tool, h: bool): bool = not(mine(a)) and keeps(a, h) and now == a

  /** 2.55までの、その所だけのツールの変更。初期設定で選ぶ前の記録にだけ起きる */
  action setTool(t: Tool): bool = all { app == NoTool, t != now, t.in(here), chosen' = t, picks' = Set(), said' = true, app' = app,
    here' = here, phase' = phase, flow' = flow, actor' = actor, last' = last, marks }
  /** 初期設定か、アプリ設定で、アプリ全体のツールを選ぶ。PCにないツールは選べない。選んだモデルは消さない */
  action setApp(t: Tool): bool = all { t != app, t.in(here), app' = t, said' = true,
    picks' = picks, chosen' = chosen,
    here' = here, phase' = phase, flow' = flow, actor' = actor, last' = last, marks }
  action setPick = all { now.in(here), picks' = if (FIX_EACH) picks.union(Set(now)) else Set(now), erased' = (erased or (not(FIX_EACH) and picks.exclude(Set(now)) != Set())), chosen' = if (FIX_KEEP and app == NoTool) now else chosen, said' = said, app' = app,
    here' = here, phase' = phase, flow' = flow, actor' = actor, last' = last,
    badPick' = badPick, badFlow' = badFlow, silent' = silent, holds' = holds, stale' = stale }
  /** 始める。使えない進め方なら、ここで1つの会話に変える（#fit） */
  action begin = all { phase == Rest, phase' = Preparing, flow' = (flow and (FIX_FLOW or now != Claude)), app' = app,
    chosen' = chosen, picks' = picks, said' = said, here' = here, actor' = actor, last' = last, marks }
  /** 作業用コピーと準備コマンドが終わり、会話を始める（#taskActor）。準備には何分もかかることがある */
  action opens = all { phase == Preparing, now.in(here), phase' = Talking, erased' = erased, actor' = now, last' = now, said' = false,
    chosen' = if (FIX_KEEP and app == NoTool) now else chosen, here' = here, picks' = picks, app' = app,
    flow' = if (FIX_FLOW and now == Claude) false else flow,
    badFlow' = (badFlow or (flow and now == Claude and not(FIX_FLOW))),
    // 別のツールで選んだモデルは、渡さない（picksOf）
    // 同じツールの会話が残っていれば、それを使う。覚えていたものも、そのまま
    badPick' = (badPick or (picks != Set() and not(mine(now)) and not(FIX_OWN)) or leaks(now, actor == now and holds)),
    holds' = keeps(now, actor == now and holds), stale' = (stale or olds(now, actor == now and holds)),
    silent' = (silent or (last != NoTool and last != now and not(said))) }
  /** 選んだツールがなければ、理由を出して止まる */
  action refuses = all { phase == Preparing, not(now.in(here)), phase' = Rest, app' = app,
    chosen' = chosen, picks' = picks, said' = said, here' = here, flow' = flow, actor' = actor, last' = last, marks }
  /** 読まれなかった指示を、同じ会話の次の応答で渡す。選んだモデルは、応答のたびに当て直す */
  action again = all { phase == Talking, erased' = erased,
    badPick' = (badPick or (not(FIX_PICK) and picks != Set() and not(mine(actor))) or leaks(actor, holds)),
    holds' = keeps(actor, holds), stale' = (stale or olds(actor, holds)),
    badFlow' = badFlow, silent' = silent, app' = app,
    chosen' = chosen, picks' = picks, said' = said, here' = here, phase' = phase, flow' = flow, actor' = actor, last' = last }
  action ends = all { phase == Talking, phase' = Rest, marks, app' = app,
    chosen' = chosen, picks' = picks, said' = said, here' = here, flow' = flow, actor' = actor, last' = last }
  /** アプリを起動し直す。見つかるツールは、変わることがある */
  action restart = all { nondet h = TOOLS.powerset().exclude(Set(Set())).oneOf() here' = h,
    phase' = Rest, actor' = NoTool, chosen' = chosen, picks' = picks, app' = app, said' = said, flow' = flow, last' = last, marks }

  action step = any { nondet t = TOOLS.oneOf() setTool(t), nondet t = TOOLS.oneOf() setApp(t), setPick, begin, opens, refuses, again, ends, restart }

  /** S1 あるツールで選んだモデルを、別のツールに指定しない */
  val pickFits = not(badPick)
  /** S2 ワークフローを使えないツールに、ワークフローで進めさせない */
  val flowFits = not(badFlow)
  /** S3 利用者が変えていないのに、会話の途中から別のツールで続けない */
  val neverSilent = not(silent)
  /** S4 アプリ設定で選んだ後は、始める会話は、いつもそのツール。その所の古い選択には戻らない */
  val oneTool = (app != NoTool and phase == Talking and not(said)) implies (actor == app)
  /** S5 会話のツールに戻した後は、画面に出ている、選んだものだけで応答する。別のツールに変える前に覚えたものを使わない */
  val noOldPick = not(stale)
  /** S6 あるツールで選んだモデルは、もう一方のツールで選んでも消えない */
  val eachStays = not(erased)
  // 確かめ用: わざと破れるはずの性質
  val sawClaude = not(phase == Talking and actor == Claude and last == Claude)
}
module tools_before { import tools(FIX_PICK = false, FIX_FLOW = false, FIX_KEEP = false, FIX_OWN = false, FIX_COPY = false, FIX_BACK = false, FIX_EACH = false).* }
// 選んだモデルを残すだけで、別のツールの会話にも渡してしまう形。pickFitsが破れるはず
module tools_naive { import tools(FIX_PICK = true, FIX_FLOW = true, FIX_KEEP = true, FIX_OWN = false, FIX_COPY = true, FIX_BACK = true, FIX_EACH = false).* }
// 会話が、所の記録そのものを覚える形。別のツールに変えている間に選んだものが、戻した後の会話に渡る。pickFitsが破れるはず
module tools_alias { import tools(FIX_PICK = true, FIX_FLOW = true, FIX_KEEP = true, FIX_OWN = true, FIX_COPY = false, FIX_BACK = false, FIX_EACH = false).* }
// 写しを覚えるだけの形。戻した後も、前に覚えたものを使い続ける。noOldPickが破れるはず
module tools_stale { import tools(FIX_PICK = true, FIX_FLOW = true, FIX_KEEP = true, FIX_OWN = true, FIX_COPY = true, FIX_BACK = false, FIX_EACH = false).* }
// 選んだモデルを、1つしか残さない形。eachStaysだけが破れるはず
module tools_one { import tools(FIX_PICK = true, FIX_FLOW = true, FIX_KEEP = true, FIX_OWN = true, FIX_COPY = true, FIX_BACK = true, FIX_EACH = false).* }
module tools_now { import tools(FIX_PICK = true, FIX_FLOW = true, FIX_KEEP = true, FIX_OWN = true, FIX_COPY = true, FIX_BACK = true, FIX_EACH = true).* }
