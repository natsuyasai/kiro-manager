-- 作業用コピーと、続きの作業: 不要なデータの削除、続きの開始、中止が重なった時。
-- 元にした仕様: features/ の「不要なデータの削除」（まだ要るものは削除しない）、docs/permissions.md、
--               starts.ts（ready、#continued、drop）、areas.ts（ensureArea、cleanup）。
module copies

abstract sig State {}
one sig Queued, Running, Ready, Done, Dropped extends State {}
abstract sig Fix {}
one sig FixQueued extends Fix {}                  -- 今の仕様: 順番待ちの作業が使う分も、削除しない
one sig App { fix: lone Fix }

sig Copy {}                                       -- 作業用コピー
var sig Gone in Copy {}                           -- 削除したもの
sig Task {
  var st: lone State,                             -- なければ、まだない
  var copy: lone Copy,                            -- 使う作業用コピー
  var from: lone Task,                            -- 続きなら、前の作業
  var has: set Task                               -- 今のコピーに入っている、作業の変更（自分の分も含む）
}

pred same[t: Task] { t.st' = t.st and t.copy' = t.copy and t.from' = t.from and t.has' = t.has }
pred others[ts: set Task] { all t: Task - ts | same[t] }
pred open_[t: Task] { t.st in Running + Ready }

-- 新しい作業。まだコピーはない
pred add[t: Task] { no t.st and t.st' = Queued and no t.copy' and no t.from' and no t.has' and others[t] and Gone' = Gone }
-- マージ待ちの作業の続き。前の作業は、続きと一緒にマージするものとして完了になる
pred continue_[t, old: Task] {
  no t.st and old.st = Ready and some old.copy and old.copy not in Gone
  no x: Task - old | x.copy = old.copy and (open_[x] or x.st = Queued)
  t.st' = Queued and t.copy' = old.copy and t.from' = old and no t.has'
  old.st' = Done and old.copy' = old.copy and old.from' = old.from and old.has' = old.has
  others[t + old] and Gone' = Gone
}
-- 順番が来た。コピーがなければ、元のブランチから新しく作る
pred start[t: Task] {
  t.st = Queued and t.st' = Running and t.from' = t.from
  (some t.copy and t.copy not in Gone)
    => (t.copy' = t.copy and t.has' = t + t.from.has)
    else (some c: Copy - Task.copy - Gone | t.copy' = c and t.has' = t)
  others[t] and Gone' = Gone
}
pred finish[t: Task] { t.st = Running and t.st' = Ready and t.copy' = t.copy and t.from' = t.from and t.has' = t.has and others[t] and Gone' = Gone }
pred merge[t: Task] { t.st = Ready and t.st' = Done and t.copy' = t.copy and t.from' = t.from and t.has' = t.has and others[t] and Gone' = Gone }
-- 不要なデータの削除
pred cleanup[c: Copy] {
  c in Task.copy - Gone
  no t: Task | t.copy = c and open_[t]
  some App.fix implies no t: Task | t.copy = c and t.st = Queued
  Gone' = Gone + c and others[none]
}
fact trace {
  no Gone and all t: Task | no t.st and no t.copy and no t.from and no t.has
  always ((Gone' = Gone and others[none]) or (some t: Task | add[t] or start[t] or finish[t] or merge[t])
    or (some t, o: Task | continue_[t, o]) or some c: Copy | cleanup[c])
}

-- C1 続きの作業には、前の作業の変更が必ず入っている（「一緒にマージします」と記録するため）
pred carriesOn { all t: Task | (some t.from and t.st in Running + Ready + Done) implies t.from in t.has }
-- C2 これから使うか、使っている作業用コピーは、消えない
pred copyStays { all t: Task | (t.st = Queued or open_[t]) implies no t.copy & Gone }
-- C3 1つの作業用コピーを、終わっていない2つの作業が使わない
pred oneUser { all disj a, b: Task | (open_[a] and open_[b] and some a.copy) implies a.copy != b.copy }

assert neverCutOffBefore { no App.fix implies always carriesOn }
assert staysBefore { no App.fix implies always copyStays }
assert alone { always oneUser }
assert allNow { some App.fix implies always (carriesOn and copyStays and oneUser) }
check neverCutOffBefore for 3 but 10 steps
check staysBefore for 3 but 10 steps
check alone for 3 but 10 steps
check allNow for 3 but 10 steps
run used { eventually some t: Task | some t.from and t.st = Ready } for 3 but 10 steps
