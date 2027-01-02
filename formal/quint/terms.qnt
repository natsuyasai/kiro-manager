// ターミナル: 開く、終わる、閉じると、フォルダ名の変更、プロジェクトの削除、アプリの終了が重なった時。
// 移動したフォルダへの付け直しも含む。フォルダは動かさず、記録だけを新しい場所に合わせる。
// 元にした仕様: features/ターミナル.feature、フォルダの付け直し.feature。細かい順番は terms.ts、projects.ts moveProject、moves.ts #mustRest、removal.ts #stopAll、manager.ts。
module terms {
  const FIX_LATE: bool   // trueが今の仕様: 名前の変更を始めた後は、そのプロジェクトで新しく開かせない。削除の間は、前から断る（removal.ts）
  const SLOW: bool       // true: 閉じたターミナルのシェルは、少しの間（最長3秒）動き続ける（terms.ts closeTerm）
  const FIX_END: bool    // trueが今の仕様: 閉じたターミナルのシェルが終わるまで、名前の変更は断り、削除と終了は待つ（terms.ts ending、closeAll）
  const FIX_LINK: bool   // trueが今の仕様: 中でターミナルを開いている間は、フォルダを付け直さない。falseは2.59まで
  pure val IDS = Set(1, 2, 3)
  pure val MAX = 2
  type T = Unused | Opening | Open | Failed | Closing | Shut   // Closing: 画面からは消えたが、シェルが終わるのを待っている
  type P = Here | Moving | Moved | Removing | Removed

  var ts: int -> T
  var shell: int -> bool   // シェルが動いている
  var p: P                 // プロジェクト
  var closing: bool        // アプリを終了している
  var hurt: bool           // 記録用: シェルが中で動いているまま、フォルダの名前を変えたか、消した
  var astray: bool         // 記録用: 元のフォルダでシェルが動いているまま、プロジェクトを別のフォルダに付け直した

  val counted = IDS.filter(i => ts.get(i).in(Set(Opening, Open, Failed)))
  action init = all { ts' = IDS.mapBy(_ => Unused), shell' = IDS.mapBy(_ => false), p' = Here, closing' = false, hurt' = false, astray' = false }
  action rest = all { p' = p, closing' = closing, hurt' = hurt, astray' = astray }

  action opens(i: int): bool = all { ts.get(i) == Unused, not(closing), counted.size() < MAX, not(p.in(Set(Removing, Removed))),
    FIX_LATE implies p != Moving,
    ts' = ts.set(i, Opening), shell' = shell, rest }
  action opened(i: int): bool = all { ts.get(i) == Opening, ts' = ts.set(i, Open), shell' = shell.set(i, true), rest }
  action ends(i: int): bool = all { ts.get(i) == Open, any { ts' = ts.set(i, Shut), ts' = ts.set(i, Failed) }, shell' = shell.set(i, false), rest }
  /** 閉じる。開いている途中でも、部品ごと終わらせる */
  action closes(i: int): bool = all { i.in(counted), rest,
    if (SLOW and shell.get(i)) all { ts' = ts.set(i, Closing), shell' = shell } else all { ts' = ts.set(i, Shut), shell' = shell.set(i, false) } }
  /** 閉じたターミナルのシェルが終わった */
  action died(i: int): bool = all { ts.get(i) == Closing, ts' = ts.set(i, Shut), shell' = shell.set(i, false), rest }
  /** すべて閉じて、シェルが終わるのを待つ。前は、先に閉じたもののシェルは待たなかった */
  pure def stays(a: int -> T, i: int): bool = not(FIX_END) and a.get(i) == Closing
  pure def shutAll(a: int -> T): int -> T = IDS.mapBy(i => if (a.get(i) == Unused or stays(a, i)) a.get(i) else Shut)
  pure def leftAll(a: int -> T, s: int -> bool): int -> bool = IDS.mapBy(i => stays(a, i) and s.get(i))
  action moves = all { p == Here, counted == Set(), FIX_END implies IDS.forall(i => ts.get(i) != Closing), p' = Moving, ts' = ts, shell' = shell, closing' = closing, hurt' = hurt, astray' = astray }
  action moved = all { p == Moving, p' = Moved, hurt' = (hurt or IDS.exists(i => shell.get(i))), astray' = astray, ts' = ts, shell' = shell, closing' = closing }
  /** 移動したフォルダに付け直す */
  action links = all { p == Here, FIX_LINK implies (counted == Set() and IDS.forall(i => ts.get(i) != Closing)), p' = Moved,
    astray' = (astray or IDS.exists(i => shell.get(i))), hurt' = hurt, ts' = ts, shell' = shell, closing' = closing }
  /** 削除を始める。ターミナルを閉じてから、作業が止まるのを待つ */
  action removes = all { p == Here, p' = Removing, ts' = shutAll(ts), shell' = leftAll(ts, shell), closing' = closing, hurt' = hurt, astray' = astray }
  action removed = all { p == Removing, p' = Removed, hurt' = (hurt or IDS.exists(i => shell.get(i))), astray' = astray, ts' = ts, shell' = shell, closing' = closing }
  action quits = all { not(closing), closing' = true, ts' = shutAll(ts), shell' = leftAll(ts, shell), p' = p, hurt' = hurt, astray' = astray }
  action step = any { nondet i = IDS.oneOf() any { opens(i), opened(i), ends(i), closes(i), died(i) }, moves, moved, links, removes, removed, quits }

  /** M1 同時に開けるのは、決めた数まで */
  val atMost = counted.size() <= MAX
  /** M2 アプリを終了したら、シェルは残らない */
  val quitLeavesNone = closing implies IDS.forall(i => not(shell.get(i)) and ts.get(i) != Opening)
  /** M3 シェルが動いているフォルダの、名前を変えたり、消したりしない */
  val neverHurt = not(hurt)
  /** M4 消したプロジェクトのターミナルは残らない */
  val goneMeansGone = p == Removed implies counted == Set()
  /** M5 画面にないシェルが、裏で動き続けない */
  val noHidden = IDS.forall(i => shell.get(i) implies ts.get(i).in(Set(Open, Closing)))
  /** M6 付け直した後のプロジェクトに、元のフォルダで動くターミナルが残らない */
  val neverAstray = not(astray)
  // 確かめ用: わざと破れるはずの性質
  val sawTwo = IDS.filter(i => ts.get(i) == Open).size() < 2
}
module terms_before { import terms(FIX_LATE = false, SLOW = false, FIX_END = false, FIX_LINK = false).* }
// シェルがすぐには終わらない時。前は、Linuxでは、終わるまでの間にフォルダ名を変えられた。Windowsでは、名前の変更が失敗するだけだった
module terms_linux { import terms(FIX_LATE = true, SLOW = true, FIX_END = false, FIX_LINK = true).* }
module terms_now { import terms(FIX_LATE = true, SLOW = true, FIX_END = true, FIX_LINK = true).* }
