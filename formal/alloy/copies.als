-- 作業用コピーと、続きの作業: 不要なデータの削除、続きの開始、中止が重なった時。
-- 元にした仕様: features/ の「不要なデータの削除」（まだ要るものは削除しない）、docs/permissions.md、
--               starts.ts（approveStart、ready、#continued、drop）、areas.ts（ensureArea、cleanup）。
module copies

abstract sig State {}
one sig Queued, Running, Ready, Done, Dropped extends State {}
abstract sig Fix {}
one sig FixQueued extends Fix {}                  -- 順番待ちの作業が使う分も、削除しない
one sig FixTitle extends Fix {}                   -- 今の仕様: 利用者が直した題名を入れてから、前の作業に「一緒にマージします」と残す
one sig App { fix: set Fix }
one sig Yes {}

sig Copy {}                                       -- 作業用コピー
var sig Gone in Copy {}                           -- 削除したもの
sig Task {
  var st: lone State,                             -- なければ、まだない
  var copy: lone Copy,                            -- 使う作業用コピー
  var from: lone Task,                            -- 続きなら、前の作業
  var has: set Task,                              -- 今のコピーに入っている、作業の変更（自分の分も含む）
  var led: lone Yes,                              -- 計画の中で、メインセッションが進めている
  var note: lone Task                             -- 「続きの作業「題名」と一緒にマージします」の題名が合う、続きの作業
}
var sig Merged in Task {}                         -- 変更が、元のブランチに入った作業

pred same[t: Task] {
  t.st' = t.st and t.copy' = t.copy and t.from' = t.from and t.has' = t.has and t.led' = t.led and t.note' = t.note
}
pred others[ts: set Task] { all t: Task - ts | same[t] }
pred open_[t: Task] { t.st in Running + Ready }
pred kept { Gone' = Gone and Merged' = Merged }

-- 新しい作業。まだコピーはない。計画の中の作業かどうかは、どちらもある
pred add[t: Task] {
  no t.st and t.st' = Queued and no t.copy' and no t.from' and no t.has' and no t.note'
  others[t] and kept
}
-- 終わった作業か、メインセッションが進めているマージ待ちの作業の続き（#continued）。
-- マージ待ちなら、前の作業は、続きと一緒にマージするものとして完了になる（ready）
pred continue_[t, old: Task] {
  no t.st and some old.copy and old.copy not in Gone
  old.st = Done or (old.st = Ready and some old.led)
  no x: Task - old | x.copy = old.copy and (open_[x] or x.st = Queued)
  t.st' = Queued and t.copy' = old.copy and t.from' = old and no t.has' and no t.note'
  old.copy' = old.copy and old.from' = old.from and old.has' = old.has and old.led' = old.led
  old.st = Ready
    -- 直す前は、利用者が題名を直すと、残した文の題名が合わなくなる
    => (old.st' = Done and (old.note' = t or (FixTitle not in App.fix and no old.note')))
    else (old.st' = old.st and old.note' = old.note)
  others[t + old] and kept
}
-- 順番が来た。コピーがなければ、元のブランチから新しく作る
pred start[t: Task] {
  t.st = Queued and t.st' = Running and t.from' = t.from and t.led' = t.led and t.note' = t.note
  (some t.copy and t.copy not in Gone)
    => (t.copy' = t.copy and t.has' = t + t.from.has)
    else (some c: Copy - Task.copy - Gone | t.copy' = c and t.has' = t)
  others[t] and kept
}
pred finish[t: Task] {
  t.st = Running and t.st' = Ready
  t.copy' = t.copy and t.from' = t.from and t.has' = t.has and t.led' = t.led and t.note' = t.note
  others[t] and kept
}
pred merge[t: Task] {
  t.st = Ready and t.st' = Done
  t.copy' = t.copy and t.from' = t.from and t.has' = t.has and t.led' = t.led and t.note' = t.note
  others[t] and Gone' = Gone and Merged' = Merged + t.has
}
-- 中止。マージ待ちを引き継いでいたら、前の作業をマージ待ちに戻す（drop）。残した文の題名が合う時だけ
pred drop[t: Task] {
  t.st in Queued + Ready and t.st' = Dropped
  t.copy' = t.copy and t.from' = t.from and t.has' = t.has and t.led' = t.led and t.note' = t.note
  let o = t.from |
    (some o and o.st = Done and o.copy = t.copy and o.note = t)
      => (o.st' = Ready and no o.note' and no o.led' and o.copy' = o.copy and o.from' = o.from and o.has' = o.has
          and others[t + o])
      else others[t]
  kept
}
-- 不要なデータの削除
pred cleanup[c: Copy] {
  c in Task.copy - Gone
  no t: Task | t.copy = c and open_[t]
  FixQueued in App.fix implies no t: Task | t.copy = c and t.st = Queued
  Gone' = Gone + c and Merged' = Merged and others[none]
}
fact trace {
  no Gone and no Merged and all t: Task | no t.st and no t.copy and no t.from and no t.has and no t.note
  always ((kept and others[none])
    or (some t: Task | add[t] or start[t] or finish[t] or merge[t] or drop[t])
    or (some t, o: Task | continue_[t, o]) or some c: Copy | cleanup[c])
}

-- C1 続きの作業には、前の作業の変更が必ず入っている（「一緒にマージします」と記録するため）
pred carriesOn { all t: Task | (some t.from and t.st in Running + Ready + Done) implies t.from in t.has }
-- C2 これから使うか、使っている作業用コピーは、消えない
pred copyStays { all t: Task | (t.st = Queued or open_[t]) implies no t.copy & Gone }
-- C3 1つの作業用コピーを、終わっていない2つの作業が使わない
pred oneUser { all disj a, b: Task | (open_[a] and open_[b] and some a.copy) implies a.copy != b.copy }
-- C4 まだマージしていない変更の入った作業用コピーは、消えない（中止した作業の分は除く）
pred unmergedStays { all t: Task | (t.st in Ready + Done and t not in Merged) implies no t.copy & Gone }

assert neverCutOffBefore { FixQueued not in App.fix implies always carriesOn }
assert staysBefore { FixQueued not in App.fix implies always copyStays }
assert unmergedBefore { App.fix = FixQueued implies always unmergedStays }
assert alone { always oneUser }
assert allNow { App.fix = Fix implies always (carriesOn and copyStays and oneUser and unmergedStays) }
check neverCutOffBefore for 3 but 10 steps
check staysBefore for 3 but 10 steps
check unmergedBefore for 3 but 10 steps
check alone for 3 but 10 steps
check allNow for 3 but 10 steps
run used { eventually some t: Task | some t.from and t.st = Ready } for 3 but 10 steps
run usedDrop { App.fix = Fix and (eventually some t: Task | t.st = Dropped and t.from.st = Ready) } for 3 but 10 steps
