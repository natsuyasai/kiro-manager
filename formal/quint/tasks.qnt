// 作業の一生: 順番待ち、開始、停止、再開、Kiroの終了、アプリの再起動。
// 元にした仕様: features/ の「順番待ち」「停止と再開」「止まった作業の再開」「Gitのないフォルダ」、
//               docs/usage.md の「止める」「順番待ち」。書いていない細かい順番は、コードに合わせた。
// 計画は1つだけ。計画の承認や完了の報告は requests.qnt で扱う。
// 完了を報告した後の計画、作業の「計画の承認待ち」、止めた時に残す指示は told.qnt で、検査のやり直しは checks.qnt で扱う。
module tasks {
  // ── 直した所。trueが今の仕様、falseは直す前 ──
  const FIX_REST: bool     // 一度も始まっていない停止中の作業は、ほかの作業を待たせない
  const FIX_RESUME: bool   // 止まり終わる前に押された再開も、忘れない
  const FIX_FALL: bool     // Kiroが落ちた後片付けの間に押された停止も、効く
  const FIX_CHECK: bool    // 検査中に止めた作業も、停止中にする。起動し直したら、検査中の印を消す
  const FIX_WAKE: bool     // すべて停止した後と起動し直した後は、メインセッションも自分から進めない
  const FIX_LOST: bool     // 渡していない指示がある間は、完了にしない

  const MAX: int           // 同時に動かせる数

  type State =
      New          // まだない
    | Queued       // 順番待ち（一度も始まっていない）
    | Running      // 準備中か実行中
    | Stopping     // 止める求めを受けて、止まり終わるのを待っている
    | Falling      // Kiroが落ちて、後片付けをしている（画面では、まだ実行中）
    | Checking     // 変更とテストを検査中
    | Stuck        // 停止中なのに、検査中の印が残っている（再開しても始まらない）
    | Waiting      // 質問、続行できない、結果の確認待ちなど、返事を待っている
    | Stopped      // 停止中
    | Done
    | Dropped

  type Kind =
      Planned      // 計画の手順
    | Loose        // 計画なしで、メインセッションが始めたもの
    | Direct       // 利用者が直接始めたもの

  type Task = {
    st: State,
    kind: Kind,
    git: bool,        // Gitのあるワークスペース（作業用コピーなので、ほかを待たない）
    next: bool,       // 渡す文があり、順番を待っている
    begun: bool,      // 一度でも始まった
    paused: bool,     // 計画と一緒に止めた（計画を再開すると続く）
    retried: bool,    // 自動の再開を、もう1回使った
    halt: bool        // Fallingの間に停止が押された
  }

  // Gitのない作業は、どれも同じフォルダを変えるものとする（いちばんきびしい場合）
  pure val IDS = Set(1, 2, 3)
  pure def isLive(s: State): bool = s.in(Set(Running, Stopping, Falling))
  pure def isOpen(s: State): bool = not(s.in(Set(New, Queued, Done, Dropped)))

  var ts: int -> Task
  var planOn: bool                // 計画が進行中か。falseは一時停止
  // 下の2つは記録用（アプリにはない）
  var rest: Set[int]              // 利用者が1つだけ止めて、まだ動かしてよいと言っていない作業
  var calm: bool                  // すべて停止したか、起動し直した後、利用者がまだ何もしていない

  action init = {
    nondet kinds = IDS.setOfMaps(Set(Planned, Loose, Direct)).oneOf()
    nondet gits = IDS.setOfMaps(Bool).oneOf()
    // 番号の付け方だけが違うものは、1回だけ調べる（対称性）
    val rank = IDS.mapBy(i => (if (kinds.get(i) == Planned) 0 else if (kinds.get(i) == Loose) 2 else 4)
      + (if (gits.get(i)) 1 else 0))
    all {
      rank.get(1) <= rank.get(2), rank.get(2) <= rank.get(3),
      ts' = IDS.mapBy(i => { st: New, kind: kinds.get(i), git: gits.get(i), next: false,
        begun: false, paused: false, retried: false, halt: false }),
      planOn' = true,
      rest' = Set(),
      calm' = false,
    }
  }

  action write(i: int, t: Task): bool = ts' = ts.set(i, t)

  // ── 順番待ち（queue.ts） ──
  /** 送った文を、順番待ちに入れる */
  pure def queued(t: Task): Task =
    { ...t, next: true, st: if (t.begun) t.st else Queued }

  /** 同じフォルダを変えている、先に終わるのを待つ相手 */
  def rivals(i: int): Set[int] =
    if (ts.get(i).git) Set() else
      IDS.filter(j => j != i and not(ts.get(j).git) and isOpen(ts.get(j).st)
        and not(FIX_REST and not(ts.get(j).begun)))

  /** 計画や状態が許すか。空きと相手は、ここでは見ない */
  def mayGo(i: int): bool = {
    val t = ts.get(i)
    t.next and t.st.in(Set(Queued, Stopped, Waiting)) and (t.kind == Planned implies planOn)
  }
  val live = IDS.filter(i => isLive(ts.get(i).st))

  action start(i: int): bool = all {
    mayGo(i), live.size() < MAX, rivals(i) == Set(),
    write(i, { ...ts.get(i), st: Running, begun: true, next: false, halt: false }),
    planOn' = planOn, rest' = rest, calm' = calm,
  }

  // ── メインセッションと利用者が作業を足す、答える ──
  action create(i: int): bool = {
    val t = ts.get(i)
    // 利用者が直接始めたもののほかは、メインセッションが動いている間だけ
    all { t.st == New, t.kind == Planned implies planOn, t.kind == Direct or not(calm),
      write(i, queued(t)), planOn' = planOn, rest' = rest, calm' = false }
  }
  /** メインセッションの返事。止まっている作業には送れない（lead.ts #send） */
  action mainSends(i: int): bool = {
    val t = ts.get(i)
    all { t.kind != Direct, t.st == Waiting, FIX_WAKE implies not(calm),
      write(i, queued(t)), planOn' = planOn, rest' = rest, calm' = calm }
  }
  /** 利用者が、その作業に直接書く。動かしてよいという意味になる */
  action userSends(i: int): bool = {
    val t = ts.get(i)
    all { t.st.in(Set(Waiting, Stopped, Queued)),
      write(i, queued(t)), planOn' = planOn, rest' = rest.exclude(Set(i)), calm' = false }
  }
  action userResumes(i: int): bool = {
    val t = ts.get(i)
    all { t.st == Stopped, not(t.next),
      write(i, { ...queued(t), retried: false }), planOn' = planOn, rest' = rest.exclude(Set(i)), calm' = false }
  }
  /** 結果を受け入れて完了にする */
  action accepts(i: int): bool = {
    val t = ts.get(i)
    all { t.st == Waiting, FIX_LOST implies not(t.next),
      write(i, { ...t, st: Done }), planOn' = planOn, rest' = rest, calm' = calm }
  }
  action drops(i: int): bool = {
    val t = ts.get(i)
    all { isOpen(t.st) or t.st == Queued, not(isLive(t.st)), t.st != Checking,
      write(i, { ...t, st: Dropped, next: false }), planOn' = planOn, rest' = rest, calm' = calm }
  }
  /** もう一度検査。順番待ちの間も押せる（checks.ts recheck） */
  action rechecks(i: int): bool = {
    val t = ts.get(i)
    all { t.st == Waiting, write(i, { ...t, st: Checking }), planOn' = planOn, rest' = rest, calm' = calm }
  }

  // ── Kiroの側で起きること ──
  action kiroReplies(i: int): bool = {
    val t = ts.get(i)
    all { t.st == Running, any { write(i, { ...t, st: Waiting }), write(i, { ...t, st: Checking }) },
      planOn' = planOn, rest' = rest, calm' = calm }
  }
  action checkEnds(i: int): bool = {
    val t = ts.get(i)
    all { t.st == Checking, write(i, { ...t, st: Waiting }), planOn' = planOn, rest' = rest, calm' = calm }
  }
  action kiroFalls(i: int): bool = {
    val t = ts.get(i)
    all { t.st == Running, write(i, { ...t, st: Falling, halt: false }), planOn' = planOn, rest' = rest, calm' = calm }
  }
  /** 後片付けが終わった。任せた作業なら、1回だけ自動で再開する（tasks.ts #runTask のcatch） */
  action fallen(i: int): bool = {
    val t = ts.get(i)
    val again = t.kind != Direct and not(t.retried) and (t.kind == Planned implies planOn)
      and not(FIX_FALL and t.halt)
    val still = FIX_RESUME and t.halt and t.kind == Planned and planOn and not(i.in(rest))
    all { t.st == Falling,
      write(i, if (again) { ...t, st: Stopped, retried: true, next: true, halt: false }
             else { ...t, st: Stopped, halt: false, next: still }),
      planOn' = planOn, rest' = rest, calm' = calm }
  }
  /** 止まり終わった */
  action stopped(i: int): bool = {
    val t = ts.get(i)
    // 止まり終わる前に計画が再開されていたら、続ける
    val still = FIX_RESUME and t.kind == Planned and planOn and not(i.in(rest))
    all { t.st == Stopping, write(i, { ...t, st: Stopped, next: still }), planOn' = planOn, rest' = rest, calm' = calm }
  }

  // ── 停止と再開 ──
  /** 1つの作業を止めた後の記録（tasks.ts stop） */
  pure def halted(t: Task): Task =
    if (t.st == Running) { ...t, st: Stopping }
    else if (t.st == Falling) { ...t, halt: true }
    // 検査だけをやめる。順番待ちの文は残るので、空けば始まる
    else if (t.st == Checking) { ...t, st: if (FIX_CHECK and t.next) Stopped else Waiting, next: if (FIX_CHECK) false else t.next }
    else if (t.st == Stuck) { ...t, st: Stopped }
    else if (t.next) { ...t, st: Stopped, next: false }
    else t

  action userStops(i: int): bool = {
    val t = ts.get(i)
    // 検査をやめるだけなら、作業を止めたことにはならない。次をどうするかは、メインセッションが決めてよい
    val only = t.st == Checking and not(t.next)
    all { t.st.in(Set(Running, Falling, Checking, Stuck)) or (t.next and mayGo(i)),
      write(i, halted(t)), planOn' = planOn, rest' = if (only) rest else rest.union(Set(i)), calm' = calm }
  }
  /** すべて停止。計画の順番待ちは、計画と一緒に止まる（plans.ts stopAll） */
  action stopAll = {
    val busy = IDS.filter(i => ts.get(i).st.in(Set(Running, Stopping, Falling, Checking)))
    val loose = IDS.filter(i => ts.get(i).next and not(isLive(ts.get(i).st)) and ts.get(i).kind != Planned)
    all {
      planOn or busy != Set() or loose != Set(),
      ts' = IDS.mapBy(i => {
        val t = ts.get(i)
        if (i.in(loose)) { ...t, st: Stopped, next: false }
        else if (FIX_CHECK and t.st == Checking and t.kind == Loose) { ...t, st: Stopped }
        else if (i.in(busy)) { ...halted(t), paused: t.kind == Planned }
        else t }),
      planOn' = false,
      rest' = rest, calm' = true,
    }
  }
  /** 計画を再開する。一緒に止めた作業だけを動かす（plans.ts resumePlan） */
  action resumePlan = {
    val mine = IDS.filter(i => ts.get(i).kind == Planned)
    val along = mine.filter(i => ts.get(i).paused)
    all {
      not(planOn),
      planOn' = true,
      ts' = IDS.mapBy(i => {
        val t = ts.get(i)
        if (not(i.in(along))) t
        else if (t.st == Stopped) { ...queued(t), paused: false }
        else { ...t, paused: false } }),
      rest' = rest.exclude(along), calm' = false,
    }
  }

  /** アプリが急に落ちて、起動し直した（manager.ts #stopAll） */
  action crash = all {
    ts' = IDS.mapBy(i => {
      val t = ts.get(i)
      val p = { ...t, paused: t.paused or (t.kind == Planned and (isLive(t.st) or t.st == Checking)) }
      if (isLive(t.st)) { ...p, st: Stopped, halt: false }
      else if (t.next and t.kind != Planned)
        { ...p, st: if (t.st == Checking and not(FIX_CHECK)) Stuck else Stopped, next: false }
      else if (t.st == Checking) { ...p, st: Waiting }
      else p }),
    planOn' = false,
    rest' = rest, calm' = true,
  }

  action step = any {
    nondet i = IDS.oneOf()
    any { create(i), start(i), mainSends(i), userSends(i), userResumes(i), accepts(i), drops(i), rechecks(i),
      kiroReplies(i), checkEnds(i), kiroFalls(i), fallen(i), stopped(i), userStops(i) },
    stopAll, resumePlan, crash,
  }

  // ── 守るべき性質 ──
  /** T1 同時に動く作業は、決めた数まで */
  val atMostMax = live.size() <= MAX
  /** T2 Gitのない同じフォルダを変え始めた作業は、終わるまで1つだけ */
  val oneWriter = IDS.filter(i => { val t = ts.get(i) not(t.git) and t.begun and isOpen(t.st) }).size() <= 1
  /** T3 止めた作業は、利用者がもう一度動かすまで、始まらない */
  val stopHolds = rest.forall(i => ts.get(i).st != Running)
  /** T4 すべて停止した後と、起動し直した後は、利用者が何かするまで、何も始まらない */
  val calmHolds = calm implies IDS.forall(i => ts.get(i).st != Running)
  /** T5 計画を再開したら、計画と一緒に止めた作業は残らず続く。止まったままなのは、個別に止めたか、2回落ちたものだけ */
  val resumeReaches = IDS.forall(i => { val t = ts.get(i)
    (planOn and t.kind == Planned and t.st == Stopped and not(t.next)) implies (i.in(rest) or t.retried) })
  /** T6 まだ何も変えていない作業だけのせいで、待たされ続けることはない */
  val noIdleBlock = IDS.forall(i =>
    (mayGo(i) and live == Set() and rivals(i) != Set()) implies rivals(i).exists(j => ts.get(j).begun))
  /** T8 検査中の印は、検査している間だけ付く */
  val noStuck = IDS.forall(i => ts.get(i).st != Stuck)
  /** T7 渡していない指示を残したまま、完了にしない */
  val noLostOrder = IDS.forall(i => ts.get(i).st == Done implies not(ts.get(i).next))

  // 確かめ用: わざと破れるはずの性質。破れれば、モデルがその状態まで動けている（何も起きないモデルではない）
  val sawAllDone = not(IDS.forall(i => ts.get(i).st == Done))
  val sawFull = live.size() < MAX
}

// 直す前（2.49.0）
module tasks_before {
  import tasks(FIX_REST = false, FIX_RESUME = false, FIX_FALL = false, FIX_CHECK = false, FIX_WAKE = false, FIX_LOST = false, MAX = 2).*
}
// 今の仕様
module tasks_now {
  import tasks(FIX_REST = true, FIX_RESUME = true, FIX_FALL = true, FIX_CHECK = true, FIX_WAKE = true, FIX_LOST = true, MAX = 2).*
}
