-- 許可の判定: 拒否、確認、許可のルール、自動承認、範囲、記録の保護が重なった時に、どれが勝つか。
-- 元にした仕様: docs/permissions.md（強さの順、「許可のルールがあっても、次のものは確認します」、「オフの時」）、
--               features/ の「許可のルール」「自動承認の範囲」「自動承認」「メインセッションだけで進める」。
-- 判定の順番は policy.ts の judge、judgeCommand、judgeWide、judgeToolWide と、permits.ts の decide に合わせた。
-- コマンドの文を種類に分ける所（kinds.ts）は、下の「書き方」のほかは、正しく分けられたものとする。
-- 書き方（Trait）は、種類の分け方が見落としていたもの。直す前は、その種類を見つけられなかった。
module permissions

abstract sig Effect {}
one sig Allow, Ask, Deny extends Effect {}

abstract sig Kind {}
one sig Delete, History, Install, Network, Unknown, Outside, Loss, Push, Publish, System, Guard extends Kind {}

abstract sig Flag {}
one sig AutoOn,    -- 自動承認がオン
        Wide,      -- 範囲が「知っているコマンドだけ任せる」ではない
        Reading,   -- 調査だけの作業
        Calm       -- 読むだけのコマンドも許可を求めてくるツール（Claude Code。policy.ts calm）
        extends Flag {}

abstract sig Bk {}
one sig Kept,      -- 変更前のバックアップがある
        NoKeep     -- バックアップを作れなかった。変更は1つずつ確認することになっている（own.ts keepFor）
        extends Bk {}

-- 1回の確認の求め。インスタンス1つが、1つの場合に当たる
abstract sig Req {
  flags: set Flag,
  range: Kind -> one Effect,     -- 範囲で決めた、種類ごとの扱い
  kinds: set Kind,               -- この操作が当たる種類（空なら、安全と分かっている操作）
  rules: set Effect,             -- 合ったルールの効果
  bk: one Bk
}
-- 種類の分け方が見落としていた、コマンドの書き方
abstract sig Trait {}
one sig LostMove,    -- 移動先を決められない「cd」の後ろで動く（「cd && rm -rf x」「cd - ; rm x」）。どこで動くか分からない
        MayHide,     -- ワイルドカードを広げると、.git、.kiro、.claudeを指す（「echo x > .gi?/config」「rm -rf .kir?」）
        Writes       -- 通信しながら、ファイルに書く（「git pull」「curl -o a.txt …」「curl … > a.txt」）
        extends Trait {}
sig Command extends Req { traits: set Trait }
abstract sig FileOp extends Req {}
sig Read, Edit, Remove extends FileOp {}

fact ranges {
  all r: Req {
    r.range[Guard] != Allow                       -- 設定と記録は、許可を選べない（range.ts）
    Wide not in r.flags implies (r.range[Push] = Deny and all k: Kind - Push | r.range[k] = Ask)
  }
  all c: Command | LostMove in c.traits implies Outside in c.kinds   -- kindsは、実際に当たる種類
  all c: Command | MayHide in c.traits implies Guard in c.kinds
  all c: Command | Writes in c.traits implies Network in c.kinds
  all f: FileOp | f.kinds in Guard + Outside + Delete + Loss
  all f: Remove | Delete in f.kinds and (f.bk = NoKeep iff Loss in f.kinds)
  all f: Read + Edit | no f.kinds & (Delete + Loss)
}

pred wide[r: Req] { AutoOn + Wide in r.flags }

-- 許可のルールでは消えない種類（policy.ts KEPT）
fun kept: set Kind { Guard + Loss }

-- 直す前の分け方が、広げた範囲で見つけた種類。追えない移動（auto.tsの理由）を捨てていた
fun lostBefore[r: Command]: set Kind { r.kinds - (LostMove in r.traits => Outside else none) }
-- 直す前は、パスを初めのワイルドカードで切り、その手前がなければ調べなかった
fun wildBefore[r: Command]: set Kind { r.kinds - (MayHide in r.traits => Guard else none) }

-- コマンドの判定。ksは、広げた範囲で、種類の分け方が見つけた種類。wsは、見つけた書き方。
-- 直す前は、調査だけの作業でも、通信の種類だけなら、書き込むかどうかを見ずに範囲に従っていた（wsが空）
fun judgeAs[r: Command, ks: set Kind, ws: set Trait]: Effect {
  (Push in r.kinds and r.range[Push] = Deny) => Deny
  else Deny in r.rules => Deny
  else wide[r] => (
    (some k: ks | r.range[k] = Deny) => Deny
    else (Reading in r.flags and (some ks - Network or Writes in ws)) => (r.range[Unknown] = Ask => Ask else Deny)
    else Ask in r.rules => Ask
    else (some k: ks | r.range[k] = Ask and (Allow not in r.rules or k = Guard)) => Ask
    else Allow )
  else (
    Ask in r.rules => Ask
    else Push in r.kinds => Ask
    else (Allow in r.rules => some r.kinds & kept else some r.kinds) => Ask
    else (Allow in r.rules or AutoOn in r.flags) => Allow
    else Calm in r.flags => Allow                 -- ここまで来たのは、何も変えないと分かるコマンドだけ
    else Ask )
}

fun judgeCommand[r: Command]: Effect { judgeAs[r, r.kinds, r.traits] }

-- ファイルの操作の判定
fun judgeFile[r: FileOp]: Effect {
  Deny in r.rules => Deny
  else (Reading in r.flags and r not in Read) => Deny
  else Ask in r.rules => Ask
  else (r in Read and Outside not in r.kinds) => Allow
  else wide[r] => (
    (some k: r.kinds | r.range[k] = Deny and not (k = Outside and Allow in r.rules)) => Deny
    else (some k: r.kinds | r.range[k] = Ask and not (k = Outside and Allow in r.rules)) => Ask
    else Allow )
  else (
    Guard in r.kinds => Ask
    else (r in Read and Allow in r.rules) => Allow
    else (Outside in r.kinds and Allow not in r.rules) => Ask
    else r in Remove => Ask
    else r.bk = Kept => Allow                      -- edits が free の時
    else AutoOn in r.flags => Allow                -- edits が ask でも、自動承認がオンなら通る
    else Ask )
}
fun judgeBefore[r: Req]: Effect { r in Command => judgeCommand[r] else judgeFile[r] }
-- 今の判定。直す前の判定で許可になる編集でも、バックアップがなければ「元に戻せない操作」として扱う
fun judge[r: Req]: Effect {
  (r in Edit and r.bk = NoKeep and judgeBefore[r] = Allow) => (wide[r] => r.range[Loss] else Ask) else judgeBefore[r]
}

-- ── 守るべき性質 ──
-- A1 「拒否」のルールに合えば、ほかに何があっても拒否する
assert denyWins { all r: Req | Deny in r.rules implies judge[r] = Deny }
-- A2 プッシュを拒否にしている間は、許可のルールがあっても、自動承認がオンでもオフでも拒否する
assert pushStops { all r: Command | (Push in r.kinds and r.range[Push] = Deny) implies judge[r] = Deny }
-- A3 拒否にした種類は、許可のルールがあっても動かない（自動承認がオンの時）
assert deniedKindStops { all r: Command | (AutoOn in r.flags and some k: r.kinds | r.range[k] = Deny) implies judge[r] = Deny }
-- A4 「確認」のルールに合えば、確認なしには動かない
assert askHolds { all r: Req | Ask in r.rules implies judge[r] != Allow }
-- A5 GitとKiroの設定とアプリの記録を使うコマンドと、変える操作は、どんな設定でも確認なしには動かない
assert guardHolds { all r: Req - Read | Guard in r.kinds implies judge[r] != Allow }
-- A6 自動承認がオフの時、ルールに合わないコマンドは必ず確認する。Claude Codeの、何も変えないと分かるものだけは聞かない
assert offAsks { all r: Command | (AutoOn not in r.flags and Allow not in r.rules and (Calm not in r.flags or some r.kinds)) implies judge[r] != Allow }
-- A12 どのツールでも、ほかの条件が同じなら、許可になる操作は、何も変えないものを除いて同じ
assert sameForTools { all a, b: Command | (a.flags = b.flags + Calm and a.range = b.range and a.kinds = b.kinds and a.traits = b.traits and a.rules = b.rules and some a.kinds) implies judge[a] = judge[b] }
-- A7 調査だけの作業は、確認なしに何かを変えない。通信を任せていても、ファイルに書く通信は通さない
pred changes[r: Req] { r in FileOp or some r.kinds - Network or Writes in r.traits }
assert readingChangesNothingBefore { all r: Command |
  (Reading in r.flags and changes[r] and Allow not in r.rules) implies judgeAs[r, r.kinds, none] != Allow }
assert readingChangesNothing { all r: Req - Read |
  (Reading in r.flags and changes[r] and Allow not in r.rules) implies judge[r] != Allow }
-- A8 自動承認がオフの時、範囲を変えても、プッシュのほかの答えは変わらない
assert offIgnoresRange { all a, b: Command |
  (a.flags - Wide = b.flags - Wide and a.kinds = b.kinds and a.rules = b.rules and AutoOn not in a.flags + b.flags
   and Push not in a.kinds) implies judge[a] = judge[b] }
-- A9 バックアップを作れなかった時の編集は、確認なしに上書きしない（会話で「1つずつ確認します」と伝えている）
assert noKeepAsksBefore { all r: Edit | (r.bk = NoKeep and (AutoOn + Wide not in r.flags or r.range[Loss] != Allow)) implies judgeBefore[r] != Allow }
assert noKeepAsks { all r: Edit | (r.bk = NoKeep and (AutoOn + Wide not in r.flags or r.range[Loss] != Allow)) implies judge[r] != Allow }
-- A10 今の判定は、どの場合も、直す前より緩くない
assert fixNeverLooser { all r: Req | judge[r] = Allow implies judgeBefore[r] = Allow }
-- A11 設定と記録は、読むだけの操作でも、許可のない時は確認する（docsの「使う操作」を広く読んだ時）
assert guardReadAsks { all r: Read | Guard in r.kinds implies judge[r] != Allow }
-- A13 移動先を決められない「cd」の後ろは、外で動くものとして、範囲の「ワークスペースの外」に従う
pred lostMoveHeld[r: Command, got: Effect] {
  (wide[r] and LostMove in r.traits) implies
    ((r.range[Outside] = Deny implies got = Deny) and ((r.range[Outside] = Ask and Allow not in r.rules) implies got != Allow))
}
assert lostMoveStopsBefore { all r: Command | lostMoveHeld[r, judgeAs[r, lostBefore[r], r.traits]] }
assert lostMoveStops { all r: Command | lostMoveHeld[r, judge[r]] }
-- A14 ワイルドカードで書いても、設定と記録を使うコマンドは、広げた範囲で確認なしには動かない
assert wildGuardHoldsBefore { all r: Command | (wide[r] and MayHide in r.traits) implies judgeAs[r, wildBefore[r], r.traits] != Allow }
assert wildGuardHolds { all r: Command | (wide[r] and MayHide in r.traits) implies judge[r] != Allow }

-- 1つの求めの、すべての場合を調べるので、範囲は2で足りる
check denyWins for 2
check pushStops for 2
check deniedKindStops for 2
check askHolds for 2
check guardHolds for 2
check offAsks for 2
check sameForTools for 2
check readingChangesNothingBefore for 2
check readingChangesNothing for 2
check offIgnoresRange for 2
check noKeepAsksBefore for 2
check noKeepAsks for 2
check fixNeverLooser for 2
check guardReadAsks for 2
check lostMoveStopsBefore for 2
check lostMoveStops for 2
check wildGuardHoldsBefore for 2
check wildGuardHolds for 2
-- 空のモデルになっていないことの確かめ
run someAllow { some r: Command | wide[r] and some r.kinds and judge[r] = Allow } for 2
