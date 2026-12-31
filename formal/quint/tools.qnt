// 使うツールの切り替え: 作業の途中でツールやモデルを変えた時と、起動した時にツールが見つからない時。
// 2.56から、使うツールはアプリ全体で1つ（app）。初期設定で選ぶまでは、前の版と同じように、その所で選んだもの（chosen）で進む。
// 元にした仕様: features/ の「使うツール」、docs/projects.md の「使うツールを選ぶ」。細かい順番は models.ts setTool、setPick、tasks.ts begin、#fit、#taskActor、actors.ts converse、shared/tools.ts toolFor。
module tools {
  // 直した所。trueが今の仕様、falseは直す前
  const FIX_PICK: bool   // 選んだモデルは、そのモデルを選んだツールの会話にだけ使う
  const FIX_FLOW: bool   // ワークフローを使えるかは、会話を始める時のツールで決める
  const FIX_KEEP: bool   // 選んでいなくても、一度使ったツールか、モデルを選んだツールを、選んだものとして残す
  const FIX_OWN: bool    // アプリのツールを変えても残る、選んだモデルは、選んだ時のツールの会話にだけ渡す（2.56）

  type Tool = NoTool | Kiro | Claude
  type Phase = Rest | Preparing | Talking
  pure val TOOLS = Set(Kiro, Claude)

  var app: Tool             // アプリ設定で選んだツール。初期設定で選ぶまではNoTool
  var chosen: Tool          // 2.55までの記録にある、その所で選んだツール。appを選んだ後は使わない
  var here: Set[Tool]       // このPCで見つかったツール
  var pick: Tool            // 選んだモデルが、どちらのツールのものか。選んでいなければNoTool
  var phase: Phase
  var flow: bool            // ワークフローで進める作業
  var actor: Tool           // 今の会話のツール
  var last: Tool            // 記録用: 前に会話を進めたツール
  var said: bool            // 記録用: その後に、利用者がツールを変えた
  var badPick: bool
  var badFlow: bool
  var silent: bool

  pure def toolFor(c: Tool, h: Set[Tool]): Tool =
    if (c != NoTool) c else if (Kiro.in(h)) Kiro else Claude
  val now = if (app != NoTool) app else toolFor(chosen, here)

  action init = all { app' = NoTool, chosen' = NoTool, nondet h = TOOLS.powerset().exclude(Set(Set())).oneOf() here' = h, pick' = NoTool,
    phase' = Rest, nondet f = Set(true, false).oneOf() flow' = f, actor' = NoTool, last' = NoTool, said' = false,
    badPick' = false, badFlow' = false, silent' = false }
  action marks = all { badPick' = badPick, badFlow' = badFlow, silent' = silent }

  /** 利用者がツールを変える。モデルは、選んでいない状態に戻る。作業の途中でも変えられる */
  /** 2.55までの、その所だけのツールの変更。初期設定で選ぶ前の記録にだけ起きる */
  action setTool(t: Tool): bool = all { app == NoTool, t != now, t.in(here), chosen' = t, pick' = NoTool, said' = true, app' = app,
    here' = here, phase' = phase, flow' = flow, actor' = actor, last' = last, marks }
  /** 初期設定か、アプリ設定で、アプリ全体のツールを選ぶ。PCにないツールは選べない。選んだモデルは消さない */
  action setApp(t: Tool): bool = all { t != app, t.in(here), app' = t, said' = true,
    pick' = pick, chosen' = chosen,
    here' = here, phase' = phase, flow' = flow, actor' = actor, last' = last, marks }
  action setPick = all { now.in(here), pick' = now, chosen' = if (FIX_KEEP and app == NoTool) now else chosen, said' = said, app' = app,
    here' = here, phase' = phase, flow' = flow, actor' = actor, last' = last, marks }
  /** 始める。使えない進め方なら、ここで1つの会話に変える（#fit） */
  action begin = all { phase == Rest, phase' = Preparing, flow' = (flow and (FIX_FLOW or now != Claude)), app' = app,
    chosen' = chosen, pick' = pick, said' = said, here' = here, actor' = actor, last' = last, marks }
  /** 作業用コピーと準備コマンドが終わり、会話を始める（#taskActor）。準備には何分もかかることがある */
  action opens = all { phase == Preparing, now.in(here), phase' = Talking, actor' = now, last' = now, said' = false,
    chosen' = if (FIX_KEEP and app == NoTool) now else chosen, here' = here, pick' = pick, app' = app,
    flow' = if (FIX_FLOW and now == Claude) false else flow,
    badFlow' = (badFlow or (flow and now == Claude and not(FIX_FLOW))),
    // 別のツールで選んだモデルは、渡さない（pickedFor）
    badPick' = (badPick or (pick != NoTool and pick != now and not(FIX_OWN))),
    silent' = (silent or (last != NoTool and last != now and not(said))) }
  /** 選んだツールがなければ、理由を出して止まる */
  action refuses = all { phase == Preparing, not(now.in(here)), phase' = Rest, app' = app,
    chosen' = chosen, pick' = pick, said' = said, here' = here, flow' = flow, actor' = actor, last' = last, marks }
  /** 読まれなかった指示を、同じ会話の次の応答で渡す。選んだモデルは、応答のたびに当て直す */
  action again = all { phase == Talking, badPick' = (badPick or (not(FIX_PICK) and pick != NoTool and pick != actor)),
    badFlow' = badFlow, silent' = silent, app' = app,
    chosen' = chosen, pick' = pick, said' = said, here' = here, phase' = phase, flow' = flow, actor' = actor, last' = last }
  action ends = all { phase == Talking, phase' = Rest, marks, app' = app,
    chosen' = chosen, pick' = pick, said' = said, here' = here, flow' = flow, actor' = actor, last' = last }
  /** アプリを起動し直す。見つかるツールは、変わることがある */
  action restart = all { nondet h = TOOLS.powerset().exclude(Set(Set())).oneOf() here' = h,
    phase' = Rest, actor' = NoTool, chosen' = chosen, pick' = pick, app' = app, said' = said, flow' = flow, last' = last, marks }

  action step = any { nondet t = TOOLS.oneOf() setTool(t), nondet t = TOOLS.oneOf() setApp(t), setPick, begin, opens, refuses, again, ends, restart }

  /** S1 あるツールで選んだモデルを、別のツールに指定しない */
  val pickFits = not(badPick)
  /** S2 ワークフローを使えないツールに、ワークフローで進めさせない */
  val flowFits = not(badFlow)
  /** S3 利用者が変えていないのに、会話の途中から別のツールで続けない */
  val neverSilent = not(silent)
  /** S4 アプリ設定で選んだ後は、始める会話は、いつもそのツール。その所の古い選択には戻らない */
  val oneTool = (app != NoTool and phase == Talking and not(said)) implies (actor == app)
  // 確かめ用: わざと破れるはずの性質
  val sawClaude = not(phase == Talking and actor == Claude and last == Claude)
}
module tools_before { import tools(FIX_PICK = false, FIX_FLOW = false, FIX_KEEP = false, FIX_OWN = false).* }
// 選んだモデルを残すだけで、別のツールの会話にも渡してしまう形。pickFitsが破れるはず
module tools_naive { import tools(FIX_PICK = true, FIX_FLOW = true, FIX_KEEP = true, FIX_OWN = false).* }
module tools_now { import tools(FIX_PICK = true, FIX_FLOW = true, FIX_KEEP = true, FIX_OWN = true).* }
