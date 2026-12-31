// Gitのないフォルダの、1つのファイル: Kiroの編集、利用者の編集、検査、元に戻す、再適用。
// 元にした仕様: features/ の「Gitのないフォルダ」、docs/permissions.md の「行わないこと: 後から変更されたファイルを、確認せずに上書きすること」。
// 記録の項目（before、edit、after、undone）は keep.ts と同じ名前。
module undo {
  const FIX_ASK: bool      // trueが今の仕様: Kiroが書き終わった後の変更が入った内容なら、元に戻す前に確認する
  const FIX_LATER: bool    // trueが今の仕様: 結果を見せた後の変更を、作業がもう一度動き出す前（tasks.ts begin）と、上書きして元に戻す時にも控える。前は、もう一度検査する時だけ

  pure val NONE = -1
  pure val LAST = 5
  var who: int -> str      // 記録用: その版の内容を、だれが書いたか。userは作業の実行中、lateは結果を見せた後の利用者
  var top: int             // いちばん新しい版の番号
  var disk: int            // 今の内容（版の番号）
  var before: int          // 作業を始める前の内容
  var edit: int            // Kiroの編集機能が最後に書いた内容
  var after: int           // 最後に検査した時の、変わった内容
  var undone: int          // 元に戻す直前の内容
  var later: int           // 結果を見せた後に、Kiroのほかの誰かが変えた内容（noteLater）
  var busy: bool           // 作業が実行中
  var broke: Set[str]

  action init = all {
    who' = Map(0 -> "user"), top' = 0, disk' = 0, before' = 0, edit' = NONE, after' = NONE,
    undone' = NONE, later' = NONE, busy' = true, broke' = Set(),
  }
  action same = all { broke' = broke }
  action writes(name: str): bool = all { top < LAST, top' = top + 1, disk' = top + 1, who' = who.put(top + 1, name) }

  /** 利用者は、いつでも自分のエディターで書ける */
  action user = all { writes(if (busy) "user" else "late"), before' = before, edit' = edit, after' = after, undone' = undone,
    later' = later, busy' = busy, same }

  /** Kiroの編集機能。知っている内容のままなら確認なし、違えば注意を見せて確認し、今の内容を残す（guard、hold） */
  action kiro = {
    val last = if (edit != NONE) edit else before
    val known = disk == last
    all { busy, writes("kiro"), edit' = top + 1, before' = if (known) before else disk,
      after' = after, undone' = undone, later' = later, busy' = busy,
      broke' = if (known and who.get(disk) != "kiro" and disk != before) broke.union(Set("K")) else broke }
  }
  /** Kiroが動かしたコマンドの書き込み。編集機能を通らないので、何も控えない。検査では、Kiroの分とみなす */
  action command = all { busy, writes("kiro"), before' = before, edit' = edit, after' = after, undone' = undone,
    later' = later, busy' = busy, same }
  /** 結果を見せた後に変わった内容を控える（noteLater）。Kiroは動いていないので、利用者かほかのプログラムの変更 */
  def noted = if (disk != (if (after != NONE) after else before)) disk else later

  /** 検査。今の内容を、作業の結果として控える（scan） */
  action scans = all {
    after' = if (disk != before) disk else NONE,
    undone' = if (disk != before) NONE else undone,
    top' = top, disk' = disk, who' = who, before' = before, edit' = edit, same }
  action ends = all { busy, busy' = false, later' = later, scans }
  /** もう一度検査（recheck）。前の検査の後に変わった分を、先に控える */
  action again = all { not(busy), busy' = false, later' = noted, scans }
  /** 修正の依頼や再開で、作業がもう一度動き出す。終われば、また検査する */
  action restarts = all { not(busy), busy' = true, later' = if (FIX_LATER) noted else later,
    top' = top, disk' = disk, who' = who, before' = before, edit' = edit, after' = after, undone' = undone, same }

  /** 元に戻す。sureは「上書きして元に戻す」 */
  action undoes(sure: bool): bool = {
    // 調べた内容に、Kiroが書き終わった後の変更が入っていない（keep.ts byKiro）。コマンドだけが変えたファイルは、Kiroの分とみなす
    val byKiro = later != after and (edit == NONE or edit == after)
    val asks = disk != after or (FIX_ASK and not(byKiro))
    all { not(busy), after != NONE, sure or not(asks),
      undone' = disk, after' = NONE, disk' = before, top' = top, who' = who, before' = before, edit' = edit, busy' = busy,
      // 上書きして戻した、Kiroのものでない内容は、再適用した後も確認する
      later' = if (FIX_LATER and asks) disk else later,
      broke' = if (sure) broke else if (who.get(disk) == "late") broke.union(Set("U"))
               else if (who.get(disk) == "user") broke.union(Set("W")) else broke }
  }
  action redoes = all { not(busy), undone != NONE, disk == before,
    disk' = undone, after' = undone, undone' = NONE, top' = top, who' = who, before' = before, edit' = edit, busy' = busy,
    later' = later, same }

  action step = any { user, kiro, command, ends, again, restarts, undoes(true), undoes(false), redoes }

  /** U1 元に戻す時、結果を見せた後に利用者が書いた内容を、確認せずに上書きしない */
  val undoAsks = not("U".in(broke))
  /** U4 作業の実行中に利用者が書いた内容も、確認せずに上書きしない。編集機能が書いていないファイルでは、コマンドの変更と見分けられない */
  val undoAsksDuring = not("W".in(broke))
  /** U2 Kiroの編集は、利用者が後から書いた内容を、確認せずに上書きしない */
  val editAsks = not("K".in(broke))
  /** U3 元に戻した直後の内容は、必ず再適用で取り戻せる（控えがある） */
  val canRedo = not(busy) implies (undone == NONE or undone != before)

  // 確かめ用: わざと破れるはずの性質。破れれば、モデルがその状態まで動けている（何も起きないモデルではない）
  val sawUndone = undone == NONE
}
module undo_before { import undo(FIX_ASK = false, FIX_LATER = false).* }
// 前の版: 元に戻す前の確認はあるが、修正の依頼の後の検査で、利用者の変更が作業の変更に混ざる
module undo_restart { import undo(FIX_ASK = true, FIX_LATER = false).* }
module undo_now { import undo(FIX_ASK = true, FIX_LATER = true).* }
