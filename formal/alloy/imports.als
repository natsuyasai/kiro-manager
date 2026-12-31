-- Claude Codeのsettings.jsonの取り込み: 取り込んだルールが、元のファイルより緩くならないか。
-- 元にした仕様: features/ の「Claude Codeで使える設定」、docs/permissions.md の「Claude Codeの settings.json」。
-- 読み方は claude-file.ts（ruleOf、body、hosts）、当てはめ方は rules.ts（webRule）と policy.ts（プッシュ、設定のフォルダ）に合わせた。
-- 直す前（2.59.0）は、保存できない拒否と確認（500文字を超えるパターンなど）を落として、同じファイルの許可だけを取り込んだ。
-- また、サイトの名前の拒否と確認は、ポートや利用者名を付けたURLに当たらなかった。直す前と今の両方を調べる。
module imports

abstract sig Effect {}
one sig Deny, Ask, Allow extends Effect {}
-- 緩さの順。拒否 < 確認 < 許可
fun rank[e: Effect]: Int { e = Deny => 0 else e = Ask => 1 else 2 }

-- ファイルに書いた1行の、このアプリから見た形
abstract sig Shape {}
one sig Fine,        -- このアプリのルールに直せる
        Unshaped,    -- 「道具(内容)」の形になっていない
        Unsavable,   -- 形は読めるが、長すぎるなどで、このアプリでは保存できない
        NotOurs      -- MCPやAgentなど、このアプリが判断しない道具
  extends Shape {}

-- 1回の操作。pushと、設定のフォルダを変える操作は、ルールより先に、このアプリが決める
sig Op {}
sig Push, Guarded in Op {}

sig Entry {
  effect: one Effect,
  shape: one Shape,
  hits: set Op          -- Claude Codeが、この行を当てはめる操作
}
-- このアプリが判断しない道具の行は、このアプリに届く操作には当たらない
fact { all e: Entry | e.shape = NotOurs implies no e.hits }

-- 全体を取り込まない場合。直す前は、形の読めない拒否と確認がある時だけ
pred refusedBefore { some e: Entry | e.effect != Allow and e.shape = Unshaped }
pred refusedNow { some e: Entry | e.effect != Allow and e.shape in Unshaped + Unsavable }
-- 取り込まれる行。直せないものは、理由を見せて落とす
fun takenBefore: set Entry { refusedBefore => none else shape.Fine }
fun takenNow: set Entry { refusedNow => none else shape.Fine }

-- ルールだけで決まる答え。拒否、確認、許可の順に強い。どれにも当たらなければ確認
fun byRules[es: set Entry, o: Op]: Effect {
  (some e: es | e.effect = Deny and o in e.hits) => Deny
  else (some e: es | e.effect = Ask and o in e.hits) => Ask
  else (some e: es | e.effect = Allow and o in e.hits) => Allow
  else Ask
}
-- このアプリの答え。プッシュは必ず断り、設定のフォルダを変える操作は、許可のルールがあっても確認する
fun verdict[es: set Entry, o: Op]: Effect {
  (o in Push or byRules[es, o] = Deny) => Deny
  else o in Guarded => Ask
  else byRules[es, o]
}

-- I1 取り込んだ後の答えは、元のファイルをClaude Codeが読んだ時の答えより、緩くならない
assert neverLooserBefore { some takenBefore implies all o: Op | rank[verdict[takenBefore, o]] <= rank[byRules[Entry, o]] }
assert neverLooser { some takenNow implies all o: Op | rank[verdict[takenNow, o]] <= rank[byRules[Entry, o]] }
-- I2 どんなファイルを取り込んでも、プッシュは通らない
assert pushStops { all o: Push | verdict[takenNow, o] = Deny }
-- I3 どんなファイルを取り込んでも、設定のフォルダを変える操作は、聞かずには通らない
assert guardHolds { all o: Guarded | verdict[takenNow, o] != Allow }
-- I4 落とした行は、全体を断らない限り、許可だけ。拒否と確認で落とすのは、このアプリが判断しない道具の行だけ
assert onlyAllowsDropped { not refusedNow implies all e: Entry - takenNow | e.effect = Allow or e.shape = NotOurs }

-- サイトの名前で書いた拒否と確認（WebFetch(domain:名前)）。同じサイトに届くURLの書き方は、いくつもある
sig Host {}
abstract sig Form {}
one sig Bare, WithPort, WithUser, WithDot extends Form {}
sig Url { to: one Host, form: one Form }
sig HostRule { on: one Host }
-- 直す前: 「://」の後から、初めの「/」までの文字が、名前と同じ時だけ
pred hitsBefore[r: HostRule, u: Url] { u.to = r.on and u.form = Bare }
-- 今: URLとして読んだ、サイトの名前で比べる
pred hitsNow[r: HostRule, u: Url] { u.to = r.on }
-- I5 拒否か確認にしたサイトに届くURLは、どの書き方でも当たる
assert hostHeldBefore { all r: HostRule, u: Url | u.to = r.on implies hitsBefore[r, u] }
assert hostHeld { all r: HostRule, u: Url | u.to = r.on implies hitsNow[r, u] }
-- I6 別のサイトには、当たらない
assert otherHostFree { all r: HostRule, u: Url | u.to != r.on implies not hitsNow[r, u] }

check neverLooserBefore for 5
check neverLooser for 5
check pushStops for 5
check guardHolds for 5
check onlyAllowsDropped for 5
check hostHeldBefore for 5
check hostHeld for 5
check otherHostFree for 5
run used { some takenNow and (some e: Entry - takenNow | e.shape = Unsavable) and (some o: Op | verdict[takenNow, o] = Allow) } for 5
