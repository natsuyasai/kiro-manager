// Gitのないフォルダの、1つのファイル: Kiroの編集、利用者の編集、検査、元に戻す、再適用。
// 元にした仕様: features/ の「Gitのないフォルダ」、docs/permissions.md の「行わないこと: 後から変更されたファイルを、確認せずに上書きすること」。
// 記録の項目（before、edit、after、undone）は keep.ts と同じ名前。
module undo {
  const FIX_ASK: bool      // trueが今の仕様: Kiroの編集機能が最後に書いた内容でなければ、元に戻す前に確認する

  pure val NONE = -1
  pure val LAST = 5
  var who: int -> str      // 記録用: その版の内容を、だれが書いたか
  var top: int             // いちばん新しい版の番号
  var disk: int            // 今の内容（版の番号）
  var before: int          // 作業を始める前の内容
  var edit: int            // Kiroの編集機能が最後に書いた内容
  var after: int           // 最後に検査した時の、変わった内容
  var undone: int          // 元に戻す直前の内容
  var busy: bool           // 作業が実行中
  var broke: Set[str]

  action init = all {
    who' = Map(0 -> "user"), top' = 0, disk' = 0, before' = 0, edit' = NONE, after' = NONE,
    undone' = NONE, busy' = true, broke' = Set(),
  }
  action same = all { broke' = broke }
  action writes(name: str): bool = all { top < LAST, top' = top + 1, disk' = top + 1, who' = who.put(top + 1, name) }

  /** 利用者は、いつでも自分のエディターで書ける */
  action user = all { writes("user"), before' = before, edit' = edit, after' = after, undone' = undone, busy' = busy, same }

  /** Kiroの編集機能。知っている内容のままなら確認なし、違えば注意を見せて確認し、今の内容を残す（guard、hold） */
  action kiro = {
    val last = if (edit != NONE) edit else before
    val known = disk == last
    all { busy, writes("kiro"), edit' = top + 1, before' = if (known) before else disk,
      after' = after, undone' = undone, busy' = busy,
      broke' = if (known and who.get(disk) == "user" and disk != before) broke.union(Set("K")) else broke }
  }
  /** 検査。今の内容を、作業の結果として控える（scan） */
  action scans = all {
    after' = if (disk != before) disk else NONE,
    undone' = if (disk != before) NONE else undone,
    top' = top, disk' = disk, who' = who, before' = before, edit' = edit, same }
  action ends = all { busy, busy' = false, scans }
  /** もう一度検査か、修正の依頼の後の検査 */
  action again = all { not(busy), any { busy' = true, busy' = false }, scans }

  /** 元に戻す。sureは「上書きして元に戻す」 */
  action undoes(sure: bool): bool = {
    val asks = disk != after or (FIX_ASK and after != edit)
    all { not(busy), after != NONE, sure or not(asks),
      undone' = disk, after' = NONE, disk' = before, top' = top, who' = who, before' = before, edit' = edit, busy' = busy,
      broke' = if (not(sure) and who.get(disk) == "user") broke.union(Set("U")) else broke }
  }
  action redoes = all { not(busy), undone != NONE, disk == before,
    disk' = undone, after' = undone, undone' = NONE, top' = top, who' = who, before' = before, edit' = edit, busy' = busy, same }

  action step = any { user, kiro, ends, again, undoes(true), undoes(false), redoes }

  /** U1 元に戻す時、利用者が後から書いた内容を、確認せずに上書きしない */
  val undoAsks = not("U".in(broke))
  /** U2 Kiroの編集は、利用者が後から書いた内容を、確認せずに上書きしない */
  val editAsks = not("K".in(broke))
  /** U3 元に戻した直後の内容は、必ず再適用で取り戻せる（控えがある） */
  val canRedo = not(busy) implies (undone == NONE or undone != before)

  // 確かめ用: わざと破れるはずの性質。破れれば、モデルがその状態まで動けている（何も起きないモデルではない）
  val sawUndone = undone == NONE
}
module undo_before { import undo(FIX_ASK = false).* }
module undo_now { import undo(FIX_ASK = true).* }
