// 順番を待つ指示: 計画の完了の報告の後に送った指示と、計画の承認を待つ作業（ワークフロー）に送った指示。
// 元にした仕様: features/ の「順番待ち」「ワークフロー」、docs/usage.md の「止める」「順番待ち」。
// 作業は1つ。同時に動かせる数は、ほかの作業が使っているか（full）だけで表す。
// tasks.qnt は計画を「進行中か一時停止」だけで、作業の「計画の承認待ち」と、止めた時に残す文（left）を持たない。その分を、ここで調べる。
module told {
  // ── 直した所。trueが今の仕様、falseは直す前 ──
  const FIX_OVER: bool    // 完了を報告した計画の作業は、計画を待たずに、空けば始まる（queue.ts #mayGo）
  const FIX_LOOSE: bool   // その作業も、すべて停止と起動し直しで、計画のない順番待ちと同じに止める（queue.ts loose、manager.ts）
  const FIX_KEEP: bool    // 計画の承認待ちで順番待ちを止めても、利用者の指示は残す（queue.ts rest）

  type State =
      Plan         // ワークフローの計画の承認待ち
    | Waiting      // 質問や結果の確認待ち
    | Ready        // マージ待ち
    | Running
    | Stopped
    | Done         // 完了か中止

  type PlanState =
      NoPlan       // 計画のない作業
    | Active
    | Paused
    | Over         // メインセッションが完了を報告した。確認済みにするまで、作業は任せたまま

  type Item =
      Own          // 利用者が自分で書いた指示
    | Card         // 計画のカードへの答え（承認、またはワークフローを使わない）
    | Go           // 「続きから進めてください」

  var st: State
  var plan: PlanState
  var led: bool             // メインセッションに任せている
  var along: bool           // 計画と一緒に止めた
  var todo: Set[Item]       // 順番を待っている文
  var left: Set[Item]       // 止めた時に残した文。次に送る時に、一緒に渡す
  var approved: bool        // ワークフローの計画を承認した
  var full: bool            // ほかの作業が、同時に動かせる数を使い切っている
  // 下の3つは記録用（アプリにはない）
  var owed: bool            // 利用者の指示を受け取り、まだ渡していない
  var rested: bool          // 利用者がこの作業を止めて、まだ動かしてよいと言っていない
  var calm: bool            // すべて停止した後、利用者がまだ何もしていない
  var given: bool           // 利用者の指示を、作業に渡したことがある

  action init = all {
    nondet l = Bool.oneOf()
    all { led' = l, plan' = if (l) Active else NoPlan },
    st' = Running, along' = false, todo' = Set(), left' = Set(), approved' = false, full' = false,
    owed' = false, rested' = false, calm' = false, given' = false,
  }

  // ── 順番待ち（queue.ts） ──
  /** 計画に合わせて待たせる作業か */
  pure def planned(l: bool, p: PlanState, fixed: bool): bool =
    l and (if (fixed) p.in(Set(Active, Paused)) else p != NoPlan)
  val mayGo = todo != Set() and not(st.in(Set(Running, Done)))
    and (planned(led, plan, FIX_OVER) implies plan == Active)

  action keep = all { plan' = plan, led' = led, along' = along, approved' = approved, full' = full }

  action start = all {
    mayGo, not(full),
    st' = Running, todo' = Set(), left' = left,
    owed' = if (Own.in(todo)) false else owed, given' = (given or Own.in(todo)),
    rested' = rested, calm' = calm, keep,
  }
  /** ほかの作業が始まる、終わる */
  action others = all {
    full' = not(full),
    st' = st, plan' = plan, led' = led, along' = along, todo' = todo, left' = left, approved' = approved,
    owed' = owed, rested' = rested, calm' = calm, given' = given,
  }

  // ── ツールとメインセッション ──
  /** 報告が届く。始まらなかった承認は、次に持ち越さない（tasks.ts #spend） */
  action reports = all {
    st == Running,
    nondet goes = Set(Plan, Waiting, Ready).oneOf()
    st' = goes,
    approved' = false,
    todo' = todo, left' = left, plan' = plan, led' = led, along' = along, full' = full,
    owed' = owed, rested' = rested, calm' = calm, given' = given,
  }
  /** メインセッションが依頼の完了を報告する。マージ待ちは、残っていてよい（lead.ts #finish） */
  action finishes = all {
    led, plan == Active, st.in(Set(Ready, Done)), not(calm),
    plan' = Over,
    st' = st, led' = led, along' = along, todo' = todo, left' = left, approved' = approved, full' = full,
    owed' = owed, rested' = rested, calm' = calm, given' = given,
  }
  /** 利用者が完了の報告を確認済みにする。残りは、いつものカードに戻る（lead.ts settle） */
  action confirms = all {
    plan == Over, led,
    led' = false,
    st' = st, plan' = plan, along' = along, todo' = todo, left' = left, approved' = approved, full' = full,
    owed' = owed, rested' = rested, calm' = false, given' = given,
  }

  // ── 利用者 ──
  /** その作業に直接書く（tasks.ts #send） */
  action sends = all {
    st.in(Set(Plan, Waiting, Ready, Stopped)),
    todo' = left.union(todo).union(Set(Own)), left' = Set(),
    // 進め方が決まらずに止まった計画は扱わない。計画は、そのまま
    owed' = true, rested' = false, calm' = false, given' = given, st' = st, keep,
  }
  /** 計画のカードに答える（tasks.ts answerPlan） */
  action answersPlan = all {
    st == Plan, todo == Set(),
    nondet yes = Bool.oneOf()
    approved' = yes,
    todo' = left.union(Set(Card)), left' = Set(),
    owed' = owed, rested' = false, calm' = false, given' = given, st' = st,
    plan' = plan, led' = led, along' = along, full' = full,
  }
  action resumes = all {
    st == Stopped, todo == Set(),
    todo' = left.union(Set(Go)), left' = Set(),
    owed' = owed, rested' = false, calm' = false, given' = given, st' = st, keep,
  }
  /** 完了にする。渡していない指示がある間は、できない（queue.ts mustBeTold） */
  action accepts = all {
    st.in(Set(Waiting, Ready)), todo == Set(),
    st' = Done, todo' = todo, left' = left,
    owed' = owed, rested' = rested, calm' = calm, given' = given, keep,
  }
  /** 中止する。渡していない指示も、利用者が捨てたことになる */
  action drops = all {
    not(st.in(Set(Running, Done))),
    st' = Done, todo' = Set(), left' = Set(),
    owed' = false, rested' = rested, calm' = calm, given' = given, keep,
  }

  // ── 停止 ──
  /** 順番待ちをやめた後の、状態、残す文、承認（queue.ts rest） */
  val restPlan = st == Plan and (if (FIX_KEEP) Card.in(todo) else true)
  val restSt = if (restPlan) Plan else Stopped
  val restLeft = if (not(restPlan)) left.union(todo)
    else if (FIX_KEEP) left.union(todo.exclude(Set(Card))) else left
  val restApproved = if (restPlan) false else approved

  /** 1つの作業を止める（tasks.ts stop） */
  action stops = all {
    st == Running or todo != Set(),
    st' = if (st == Running) Stopped else restSt,
    left' = if (st == Running) left else restLeft,
    approved' = if (st == Running) approved else restApproved,
    todo' = Set(),
    owed' = owed, rested' = true, calm' = calm, given' = given,
    plan' = plan, led' = led, along' = along, full' = full,
  }
  /** すべて停止する。アプリを起動し直した時も、同じ決まり（plans.ts stopAll、manager.ts #stopAll） */
  action stopsAll = {
    val mine = planned(led, plan, FIX_LOOSE)
    val loose = todo != Set() and st != Running and st != Done and not(mine)
    all {
      plan' = if (plan == Active) Paused else plan,
      st' = if (st == Running) Stopped else if (loose) restSt else st,
      along' = (along or (st == Running and mine)),
      left' = if (loose) restLeft else left,
      approved' = if (loose) restApproved else approved,
      todo' = if (st == Running or loose) Set() else todo,
      owed' = owed, rested' = rested, calm' = true, given' = given, led' = led, full' = full,
    }
  }
  /** 計画を再開する。一緒に止めた作業は続く（plans.ts resumePlan） */
  action resumesPlan = all {
    plan == Paused,
    plan' = Active, along' = false,
    todo' = if (along and st == Stopped) left.union(todo).union(Set(Go)) else todo,
    left' = if (along and st == Stopped) Set() else left,
    rested' = if (along) false else rested,
    owed' = owed, calm' = false, given' = given, st' = st, led' = led, approved' = approved, full' = full,
  }

  action step = any { start, others, reports, finishes, confirms, sends, answersPlan, resumes, accepts, drops,
    stops, stopsAll, resumesPlan }

  // ── 守るべき性質 ──
  /** D1 受け取った利用者の指示は、渡すか利用者が中止するまで、どこかに残っている */
  val neverLost = owed implies Own.in(todo.union(left))
  /** D2 空いているのに、理由もなく待ち続ける指示はない。待つのは、一時停止した計画の作業だけ */
  val noSilentWait = (todo != Set() and not(full) and not(st.in(Set(Running, Done))) and not(led and plan == Paused))
    implies mayGo
  /** D3 すべて停止した後は、利用者が何かするまで、始まらない */
  val calmHolds = calm implies st != Running
  /** D4 止めた作業は、利用者がもう一度動かすまで、始まらない */
  val stopHolds = rested implies st != Running
  /** D5 順番待ちをやめた計画の承認は、持ち越さない。もう一度カードで確かめる */
  val cardAgain = (st == Plan and todo == Set()) implies not(approved)

  // 確かめ用: わざと破れるはずの性質
  val sawGiven = not(given and plan == Over)
}

// 直す前（2.56.0）
module told_before {
  import told(FIX_OVER = false, FIX_LOOSE = false, FIX_KEEP = false).*
}
// 始められるようにしただけで、すべて停止の時の扱いを変えなかった場合
module told_naive {
  import told(FIX_OVER = true, FIX_LOOSE = false, FIX_KEEP = true).*
}
// 今の仕様
module told_now {
  import told(FIX_OVER = true, FIX_LOOSE = true, FIX_KEEP = true).*
}
