// Gitのないフォルダの、1つのファイル: Kiroの編集、利用者の編集、検査、元に戻す、再適用。
// 元にした仕様: features/ の「Gitのないフォルダ」、docs/permissions.md の「行わないこと: 後から変更されたファイルを、確認せずに上書きすること」。
// 記録の項目（before、edit、after、undone）は keep.ts と同じ名前。
module undo {
  const FIX_ASK: bool      // trueが今の仕様: Kiroが書き終わった後の変更が入った内容なら、元に戻す前に確認する
  const FIX_LATER: bool    // trueが今の仕様: 結果を見せた後の変更を、作業がもう一度動き出す前（tasks.ts begin）と、上書きして元に戻す時にも控える。前は、もう一度検査する時だけ
  const FIX_WATCH: bool    // trueが今の仕様: コマンドの始まりと終わりに見比べ、コマンドが動いていない間に、編集機能のほかが変えた内容を控える（keep.ts watch、watch.ts）

  pure val NONE = -1
  pure val LAST = 5
  // 記録用: その版の内容を、だれが書いたか。作業の実行中の利用者は3つに分ける。user: コマンドが動いていない時。
  // incmd: 許可したコマンドが動いている時。unasked: 動いていない時だが、見比べる前に、許可を求めずに動いたコマンドが終わった。
  // lateは、結果を見せた後の利用者
  var who: int -> str
  var top: int             // いちばん新しい版の番号
  var disk: int            // 今の内容（版の番号）
  var before: int          // 作業を始める前の内容
  var edit: int            // Kiroの編集機能が最後に書いた内容
  var after: int           // 最後に検査した時の、変わった内容
  var undone: int          // 元に戻す直前の内容
  var later: int           // 結果を見せた後に、Kiroのほかの誰かが変えた内容（noteLater）
  var busy: bool           // 作業が実行中
  var cmd: bool            // 許可したコマンドが動いている。裏で続くコマンドは、結果を見せた後も動く
  var hidden: bool         // 許可を求めずに動いたコマンドが動いている。このアプリは、終わるまで知らない
  var seen: int            // 最後に見比べた時の内容（watch）
  var outside: int         // コマンドが動いていない間に、編集機能のほかが変えた内容
  var broke: Set[str]

  action init = all {
    who' = Map(0 -> "user"), top' = 0, disk' = 0, before' = 0, edit' = NONE, after' = NONE,
    undone' = NONE, later' = NONE, busy' = true, broke' = Set(),
    cmd' = false, hidden' = false, seen' = 0, outside' = NONE,
  }
  action same = all { broke' = broke }
  action writes(name: str): bool = all { top < LAST, top' = top + 1, disk' = top + 1, who' = who.put(top + 1, name) }
  action calm = all { cmd' = cmd, hidden' = hidden }
  action unseen = all { seen' = seen, outside' = outside }
  /** 見比べる。maybeは、前に見比べた時から今までに、コマンドが動いていたかもしれないこと */
  action looks(maybe: bool): bool = all {
    seen' = disk,
    outside' = if (FIX_WATCH and not(maybe) and disk != seen and disk != edit) disk else outside,
  }

  /** 利用者は、いつでも自分のエディターで書ける */
  action user = all { writes(if (not(busy)) "late" else if (cmd) "incmd" else "user"),
    before' = before, edit' = edit, after' = after, undone' = undone,
    later' = later, busy' = busy, same, calm, unseen }

  /** Kiroの編集機能。知っている内容のままなら確認なし、違えば注意を見せて確認し、今の内容を残す（guard、hold） */
  action kiro = {
    val last = if (edit != NONE) edit else before
    val known = disk == last
    all { busy, writes("kiro"), edit' = top + 1, before' = if (known) before else disk,
      after' = after, undone' = undone, later' = later, busy' = busy, calm,
      // 利用者は、今の内容を見て許可した。ここから先は、Kiroの編集として扱う（hold）
      seen' = if (known) seen else disk, outside' = if (known) outside else NONE,
      broke' = if (known and who.get(disk) != "kiro" and disk != before) broke.union(Set("K")) else broke }
  }
  /** Kiroが動かしたコマンドの書き込み。編集機能を通らないので、何も控えない。検査では、Kiroの分とみなす */
  action command = all { cmd or hidden, writes("kiro"), before' = before, edit' = edit, after' = after, undone' = undone,
    later' = later, busy' = busy, same, calm, unseen }
  action still = all { top' = top, disk' = disk, before' = before, edit' = edit, after' = after, undone' = undone,
    later' = later, busy' = busy, same }
  /** コマンドを許可した。動き出す前に、見比べる（watch.ts started） */
  action cmdStarts = all { busy, not(cmd), cmd' = true, hidden' = hidden, looks(false), who' = who, still }
  /** 許可したコマンドが終わった。ここまでの変更は、コマンドの分かもしれない（watch.ts ended） */
  action cmdEnds = all { cmd, cmd' = false, hidden' = hidden, looks(true), who' = who, still }
  /** ツールが、許可を求めずにコマンドを動かす（ツールの設定で許可してある時）。始まりは、このアプリに見えない */
  action hiddenStarts = all { busy, not(hidden), hidden' = true, cmd' = cmd, unseen, who' = who, still }
  /** 許可を求めなかったコマンドの終わりは見える。いつ始まったか分からないので、前に見比べた時からの変更は、コマンドの分かもしれない */
  action hiddenEnds = all { hidden, hidden' = false, cmd' = cmd, looks(true), still,
    who' = if (who.get(disk) == "user" and disk != seen and (not(FIX_WATCH) or outside != disk)) who.put(disk, "unasked") else who }
  /** 読むだけの操作や、編集の終わりにも見比べる。このアプリの知っているコマンドが動いていない時だけ、利用者の分と分かる */
  action glances = all { busy, looks(cmd), calm, who' = who, still }
  /** 結果を見せた後に変わった内容を控える（noteLater）。Kiroは動いていないので、利用者かほかのプログラムの変更 */
  def noted = if (disk != (if (after != NONE) after else before)) disk else later

  /** 検査。今の内容を、作業の結果として控える（scan） */
  action scans = all {
    after' = if (disk != before) disk else NONE,
    undone' = if (disk != before) NONE else undone,
    top' = top, disk' = disk, who' = who, before' = before, edit' = edit, same, calm }
  /** 応答が終わる。最後のコマンドの後に変わった分も、検査の前に見比べる（watch.ts settle）。許可を求めなかったコマンドは、応答の中で終わる */
  action ends = all { busy, not(hidden), busy' = false, later' = later, looks(cmd), scans }
  /** もう一度検査（recheck）。前の検査の後に変わった分を、先に控える */
  action again = all { not(busy), busy' = false, later' = noted, unseen, scans }
  /** 修正の依頼や再開で、作業がもう一度動き出す。終われば、また検査する。ここまでの変更は、今までどおりに扱う（watch.ts follow） */
  action restarts = all { not(busy), busy' = true, later' = if (FIX_LATER) noted else later, looks(true), calm,
    top' = top, disk' = disk, who' = who, before' = before, edit' = edit, after' = after, undone' = undone, same }

  /** 元に戻す。sureは「上書きして元に戻す」 */
  action undoes(sure: bool): bool = {
    // 調べた内容に、Kiroが書き終わった後の変更が入っていない（keep.ts byKiro）。コマンドだけが変えたファイルは、Kiroの分とみなす
    val marked = outside != NONE and outside != edit
    val byKiro = later != after and not(marked) and (edit == NONE or edit == after)
    val asks = disk != after or (FIX_ASK and not(byKiro))
    all { not(busy), after != NONE, sure or not(asks),
      undone' = disk, after' = NONE, disk' = before, top' = top, who' = who, before' = before, edit' = edit, busy' = busy,
      // 上書きして戻した、Kiroのものでない内容は、再適用した後も確認する
      later' = if (FIX_LATER and asks) disk else later, calm, unseen,
      broke' = if (sure) broke else if (who.get(disk) == "late") broke.union(Set("U"))
               else if (who.get(disk) == "user") broke.union(Set("W"))
               else if (who.get(disk) == "incmd") broke.union(Set("C"))
               else if (who.get(disk) == "unasked") broke.union(Set("P")) else broke }
  }
  action redoes = all { not(busy), undone != NONE, disk == before,
    disk' = undone, after' = undone, undone' = NONE, top' = top, who' = who, before' = before, edit' = edit, busy' = busy,
    later' = later, same, calm, unseen }

  action step = any { user, kiro, command, cmdStarts, cmdEnds, hiddenStarts, hiddenEnds, glances,
    ends, again, restarts, undoes(true), undoes(false), redoes }

  /** U1 元に戻す時、結果を見せた後に利用者が書いた内容を、確認せずに上書きしない */
  val undoAsks = not("U".in(broke))
  /** U4 作業の実行中の、コマンドが動いていない時に利用者が書いた内容も、確認せずに上書きしない */
  val undoAsksDuring = not("W".in(broke))
  /** U5 許可したコマンドが動いている間に利用者が書いた内容も、確認せずに上書きしない。コマンドの変更と見分けられないので、今の仕様でも破れる */
  val undoAsksInCommand = not("C".in(broke))
  /** U6 ツールが許可を求めずに動かしたコマンドが終わる前に、利用者が書いた内容も、確認せずに上書きしない。いつ始まったか分からないので、今の仕様でも破れる */
  val undoAsksUnasked = not("P".in(broke))
  /** U2 Kiroの編集は、利用者が後から書いた内容を、確認せずに上書きしない */
  val editAsks = not("K".in(broke))
  /** U3 元に戻した直後の内容は、必ず再適用で取り戻せる（控えがある） */
  val canRedo = not(busy) implies (undone == NONE or undone != before)

  // 確かめ用: わざと破れるはずの性質。破れれば、モデルがその状態まで動けている（何も起きないモデルではない）
  val sawUndone = undone == NONE
}
module undo_before { import undo(FIX_ASK = false, FIX_LATER = false, FIX_WATCH = false).* }
// 前の版: 元に戻す前の確認はあるが、修正の依頼の後の検査で、利用者の変更が作業の変更に混ざる
module undo_restart { import undo(FIX_ASK = true, FIX_LATER = false, FIX_WATCH = false).* }
// 前の版: 作業の実行中の利用者の変更を、コマンドの変更と見分けない
module undo_blind { import undo(FIX_ASK = true, FIX_LATER = true, FIX_WATCH = false).* }
module undo_now { import undo(FIX_ASK = true, FIX_LATER = true, FIX_WATCH = true).* }
