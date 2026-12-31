// Claude Codeとのやり取り: 途中の指示、「すぐに渡す」、応答の終わりの知らせが、行き違った時。
// 元にした仕様: agents/claude/link.ts（steer、cancel、#over、#turnOf）、sessions/tasks.ts（cut と #runTask の繰り返し）、features/ の「途中の指示」。
// 送る道も、受け取る道も1本で、順番は変わらない。ただし、届くまでの間に、両側が先へ進める。
module claude {
  // trueが今の仕様: 取り下げた指示を、応答が終わった後に読み始めたと知らせてきたら、その終わりまで受け取らない
  const FIX_MATCH: bool
  // trueが今の仕様: 「すぐに渡す」を押した後に書かれた指示は、途中では渡さず、止まった後の文に入れる
  const FIX_CUT: bool

  // 文の番号。1と2は応答を待つ文、0は途中の指示、3は「すぐに渡す」の後に書かれた、2つ目の途中の指示
  type ToC = Prompt(int) | Steer | Steer2 | Unsteer | Interrupt
  type ToApp = Started(int) | Result({ ab: bool, who: int })

  var toC: List[ToC]
  var toApp: List[ToApp]
  // Claude Codeの側
  var busy: int            // 今読んでいる文。いなければ-1
  var line: List[int]      // 順番待ちの文
  // アプリの側
  var turn: int            // 応答を待っている文。いなければ0
  var upto: int            // 次に送る文の番号
  var begun: bool          // 今の文を読み始めた知らせが届いた
  var held: bool           // 途中の指示を持っている（読まれたと分かっていない）
  var steered: bool
  var dropped: bool        // 読まれる前に取り下げた（link.ts の #dropped）。取り下げるのは、文1の応答の間だけ
  var stray: bool          // だれも待っていない応答が進んでいる（link.ts の #stray）
  var unread: bool         // link.ts の #unread
  var cut: bool
  var unread2: bool        // 2つ目の途中の指示を渡して、まだ読まれていない
  var steered2: bool
  var wrong: bool          // 記録用: ほかの文の終わりを、今の文の終わりとして受け取った
  var lost: bool           // 記録用: 次の文が、止められたことになった

  action init = all { toC' = [Prompt(1)], toApp' = [], busy' = -1, line' = [], turn' = 1, upto' = 2, begun' = false,
    held' = false, steered' = false, unread' = false, dropped' = false, stray' = false, cut' = false, wrong' = false, lost' = false, unread2' = false, steered2' = false }
  action appKeeps = all { unread2' = unread2, steered2' = steered2, turn' = turn, upto' = upto, begun' = begun, held' = held, steered' = steered, unread' = unread, dropped' = dropped, stray' = stray,
    cut' = cut, wrong' = wrong, lost' = lost }

  // ── Claude Code ──
  /** 文を読み始める。順番待ちがあれば、終わった後に続けて読む */
  action finish(ab: bool): bool = if (line.length() == 0)
      all { busy' = -1, line' = line, toApp' = toApp.append(Result({ ab: ab, who: busy })) }
    else all { busy' = line.head(), line' = line.tail(),
      toApp' = toApp.append(Result({ ab: ab, who: busy })).append(Started(line.head())) }
  action takes = all { toC.length() > 0, toC' = toC.tail(), appKeeps,
    match toC.head() {
      | Prompt(n) => if (busy == -1) all { busy' = n, line' = line, toApp' = toApp.append(Started(n)) }
                     else all { busy' = busy, line' = line.append(n), toApp' = toApp }
      | Steer => if (busy == -1) all { busy' = 0, line' = line, toApp' = toApp.append(Started(0)) }
                 else all { busy' = busy, line' = line.append(0), toApp' = toApp }
      | Steer2 => if (busy == -1) all { busy' = 3, line' = line, toApp' = toApp.append(Started(3)) }
                 else all { busy' = busy, line' = line.append(3), toApp' = toApp }
      | Unsteer => all { busy' = busy, line' = line.select(x => x != 0), toApp' = toApp }
      | Interrupt => if (busy == -1) all { busy' = busy, line' = line, toApp' = toApp } else finish(true)
    } }
  /** 操作の区切りで、途中の指示を読む */
  action midway = all { busy > 0, line.length() > 0, line.head() == 0 or line.head() == 3,
    line' = line.tail(), toApp' = toApp.append(Started(line.head())), busy' = busy, toC' = toC, appKeeps }
  action ends = all { busy >= 0, finish(false), toC' = toC, appKeeps }

  // ── アプリ ──
  action claudeKeeps = all { busy' = busy, line' = line }
  action steers = all { unread2' = unread2, steered2' = steered2, turn > 0, not(steered), claudeKeeps, toC' = toC.append(Steer), toApp' = toApp,
    steered' = true, held' = true, unread' = true, dropped' = dropped, stray' = stray,
    turn' = turn, upto' = upto, begun' = begun, cut' = cut, wrong' = wrong, lost' = lost }
  /** 「すぐに渡す」を押した後、止まったと分かる前に、もう1つ指示が書かれる。直す前は、これも途中で渡した（orders.ts #pass、link.ts steer） */
  action steers2 = all { not(FIX_CUT), turn == 1, cut, not(steered2), claudeKeeps, toC' = toC.append(Steer2), toApp' = toApp,
    steered2' = true, unread2' = true, steered' = steered, held' = held, unread' = unread, dropped' = dropped, stray' = stray,
    turn' = turn, upto' = upto, begun' = begun, cut' = cut, wrong' = wrong, lost' = lost }
  /** 「すぐに渡す」。読まれていない指示がある時だけ押せる（tasks.ts cut） */
  action cuts = all { unread2' = unread2, steered2' = steered2, turn == 1, held, not(cut), claudeKeeps, toApp' = toApp,
    toC' = if (unread) toC.append(Unsteer).append(Interrupt) else toC.append(Interrupt),
    cut' = true, unread' = false, dropped' = unread, stray' = stray,
    turn' = turn, upto' = upto, begun' = begun, held' = held, steered' = steered, wrong' = wrong, lost' = lost }
  action hears = all { toApp.length() > 0, toApp' = toApp.tail(), toC' = toC, claudeKeeps,
    upto' = upto, steered' = steered, steered2' = steered2,
    match toApp.head() {
      | Started(n) => all { unread2' = (unread2 and n != 3), begun' = (begun or n == turn), held' = (held and not(n == 0 and unread)), unread' = (unread and n != 0),
          dropped' = (dropped and n != 0), stray' = (stray or (n == 0 and dropped and turn != 1)),
          turn' = turn, cut' = cut, wrong' = wrong, lost' = lost }
      | Result(r) =>
          val early = FIX_MATCH and stray
          val goesOn = (unread or unread2) and not(r.ab)
          if (turn == 0 or early or goesOn) all { unread2' = unread2, dropped' = dropped, stray' = false, turn' = turn, begun' = begun, held' = held, unread' = unread, cut' = cut, wrong' = wrong, lost' = lost }
          else all { unread2' = false, dropped' = dropped, stray' = false, turn' = 0, begun' = false, held' = held, unread' = false, cut' = cut,
            wrong' = (wrong or (turn == 2 and r.who != 2)), lost' = (lost or (turn == 2 and r.ab and not(r.who == 2))) }
    } }
  /** 止まったら、読まれていない指示を、次の文として渡す */
  action hands = all { unread2' = unread2, steered2' = steered2, turn == 0, upto == 2, held or cut, claudeKeeps, toApp' = toApp,
    toC' = toC.append(Prompt(2)), turn' = 2, upto' = 3, begun' = false, held' = false,
    steered' = steered, unread' = unread, dropped' = dropped, stray' = stray, cut' = cut, wrong' = wrong, lost' = lost }

  action step = any { takes, midway, ends, steers, steers2, cuts, hears, hands }

  /** C1 応答の終わりは、待っている文のものだけを受け取る */
  val ownResult = not(wrong)
  /** C2 「すぐに渡す」で渡した文が、止められたことにはならない */
  val handedNotStopped = not(lost)
  /** C3 待っている応答は、いつか必ず終わる。両方が静かなのに、待ち続けることはない */
  val neverHangs = (toC.length() == 0 and toApp.length() == 0 and busy == -1) implies turn == 0
  // 確かめ用: わざと破れるはずの性質
  val sawSecond = not(upto == 3 and turn == 0)
}
module claude_before { import claude(FIX_MATCH = false, FIX_CUT = false).* }
// 取り下げた指示の行き違いは直したが、「すぐに渡す」の後の指示を、まだ途中で渡している
module claude_late { import claude(FIX_MATCH = true, FIX_CUT = false).* }
module claude_now { import claude(FIX_MATCH = true, FIX_CUT = true).* }
