// 検査（変更とテストを調べる）と、停止、やり直し、計画の再開。
// 元にした仕様: features/ の「停止と再開」「メインセッションに任せる」「作業の進み方」。待つ所の順番は、checks.ts の inspect に合わせた。
// 作業は1つ、検査は3回まで。tasks.qnt は検査を1つの状態で表し、どの検査の結果かを区別しない。その分を、ここで調べる。
module checks {
  // ── 直した所。trueが今の仕様、falseは直す前 ──
  const FIX_RUN: bool    // 検査ごとに目印を付け、止めた検査や替わった検査は、テストを始めず、結果も出さない（checks.ts inspect）
  const FIX_ONE: bool    // 検査をやり直している間は、計画を再開しても、2つ目の検査を始めない（plans.ts resumePlan）

  type Phase =
      None         // まだない
    | Scan         // 変更を調べている
    | Testing      // テストコマンドが動いている
    | Rescan       // テストの後に、変更を調べ直している
    | Diff         // 結果をまとめている
    | Gone         // 終わった

  type Run = { at: Phase, dead: bool }   // deadは、利用者が止めた検査

  pure val IDS = Set(1, 2, 3)

  var runs: int -> Run
  var made: int            // 始めた検査の数
  var current: int         // 目印を持つ検査。0は、なし
  var checking: bool       // 検査中の印（Task.checking）
  var unchecked: bool      // 終わりまで済んだ検査の結果がない（check が null か、途中で止めた印）
  var command: int         // 停止で止められる、登録されたテストコマンドの検査。0は、なし
  var planOn: bool         // 計画が進行中。falseは一時停止
  var along: bool          // 計画と一緒に止めた
  // 下の2つは記録用（アプリにはない）
  var leaked: bool         // 止めた検査や、替わった検査の結果を、使ってしまった
  var shown: bool          // 検査の結果を、1回でも出した

  action init = all {
    runs' = IDS.mapBy(_ => { at: None, dead: false }),
    made' = 0, current' = 0, checking' = false, unchecked' = true, command' = 0,
    planOn' = true, along' = false, leaked' = false, shown' = false,
  }

  /** 止めたか、後の検査に替わったと、その検査自身が分かるか */
  def stale(i: int): bool = not(checking) or (FIX_RUN and current != i)

  /** 新しい検査を始める */
  action begins: bool = all {
    made < 3,
    runs' = runs.set(made + 1, { at: Scan, dead: false }),
    made' = made + 1, current' = made + 1, checking' = true, unchecked' = true,
    command' = command, leaked' = leaked, shown' = shown,
  }
  /** 作業の報告の後と、「もう一度検査」。検査中は押せない（tasks.ts #received、checks.ts recheck） */
  action rechecks = all { not(checking), begins, planOn' = planOn, along' = along }

  /** 終わった検査は、自分の目印を外す */
  def freed(i: int): int = if (current == i) 0 else current
  action same = all { made' = made, planOn' = planOn, along' = along,
    checking' = checking, unchecked' = unchecked, leaked' = leaked, shown' = shown }

  /** 検査が、次の待つ所まで進む */
  action moves(i: int): bool = {
    val r = runs.get(i)
    any {
      // 変更を調べ終わった。テストコマンドを始める。登録は、後から始めたものが上書きする
      all { r.at == Scan,
        if (FIX_RUN and stale(i)) all { runs' = runs.set(i, { ...r, at: Gone }), command' = command, current' = freed(i) }
        else all { runs' = runs.set(i, { ...r, at: Testing }), command' = i, current' = current },
        same },
      // テストが終わった
      all { r.at == Testing, runs' = runs.set(i, { ...r, at: Rescan }),
        command' = if (command == i) 0 else command, current' = current, same },
      all { r.at == Rescan,
        if (stale(i)) all { runs' = runs.set(i, { ...r, at: Gone }), current' = freed(i) }
        else all { runs' = runs.set(i, { ...r, at: Diff }), current' = current },
        command' = command, same },
      // 結果を出す
      all { r.at == Diff, runs' = runs.set(i, { ...r, at: Gone }), command' = command, current' = freed(i),
        made' = made, planOn' = planOn, along' = along,
        if (FIX_RUN and stale(i)) all { checking' = checking, unchecked' = unchecked, leaked' = leaked, shown' = shown }
        else all { checking' = false, unchecked' = false, shown' = true,
          leaked' = (leaked or r.dead or IDS.exists(j => j > i and runs.get(j).at != None)) } },
    }
  }

  /** 検査を止めた後の検査。登録されたコマンドだけを止められる（tasks.ts stop） */
  def halted(i: int): Run = {
    val r = runs.get(i)
    if (r.at.in(Set(None, Gone))) r
    else if (r.at == Testing and command == i) { at: Rescan, dead: true }
    else { ...r, dead: true }
  }
  action stops = all {
    checking,
    runs' = IDS.mapBy(i => halted(i)), command' = 0, checking' = false, unchecked' = true,
    made' = made, current' = current, planOn' = planOn, along' = along, leaked' = leaked, shown' = shown,
  }
  /** すべて停止する。検査中だった作業は、計画と一緒に再開する（plans.ts stopAll） */
  action stopsAll = all {
    planOn or checking,
    runs' = if (checking) IDS.mapBy(i => halted(i)) else runs,
    command' = if (checking) 0 else command,
    checking' = false, unchecked' = (unchecked or checking),
    planOn' = false, along' = (along or checking),
    made' = made, current' = current, leaked' = leaked, shown' = shown,
  }
  /** 計画を再開する。途中で止めた検査は、やり直す（plans.ts resumePlan） */
  action resumesPlan = all {
    not(planOn),
    planOn' = true, along' = false,
    if (along and unchecked and not(FIX_ONE and checking) and made < 3) begins
    else all { runs' = runs, made' = made, current' = current, checking' = checking, unchecked' = unchecked,
      command' = command, leaked' = leaked, shown' = shown },
  }

  action step = any {
    rechecks, stops, stopsAll, resumesPlan,
    nondet i = IDS.oneOf()
    moves(i),
  }

  // ── 守るべき性質 ──
  /** K1 同じ作業のテストコマンドは、同時に1つまで */
  val oneTest = IDS.filter(i => runs.get(i).at == Testing).size() <= 1
  /** K2 止めた検査のテストコマンドは、動いていない。止めた後に始まることもない */
  val stopStops = IDS.forall(i => runs.get(i).dead implies runs.get(i).at != Testing)
  /** K3 止めた検査や、やり直す前の検査の結果は、使わない */
  val freshOnly = not(leaked)
  /** K4 検査中の印がある間は、結果を出す検査が1つ動いている */
  val noStuck = checking implies IDS.exists(i => { val r = runs.get(i) not(r.dead) and not(r.at.in(Set(None, Gone))) })

  // 確かめ用: わざと破れるはずの性質
  val sawThird = not(shown and made == 3)
}

// 直す前（2.56.0）
module checks_before {
  import checks(FIX_RUN = false, FIX_ONE = false).*
}
// 今の仕様
module checks_now {
  import checks(FIX_RUN = true, FIX_ONE = true).*
}
