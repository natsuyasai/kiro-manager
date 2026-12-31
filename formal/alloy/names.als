-- ワークスペースに頼んだファイルが、どこにできるか。
-- 元にした仕様: docs/usage.md（ワークスペースの作業に任せる）。
--   名前だけで伝えたワークスペースのつもりのファイルが、プロジェクトのフォルダの中の、同じ名前のフォルダにできてはいけない。
-- 2.49.0の判定（own.ts fences、policy.ts mixing）と、2.49.1で足した判定（namesakes.ts）を比べる。
module names

sig Name {}
sig Dir { up: lone Dir, name: one Name }
fact tree {
  no d: Dir | d in d.^up
  all disj a, b: Dir | a.up = b.up implies a.name != b.name
}
one sig Project { dir: one Dir }                   -- メインセッションが動くフォルダ
sig Place { dir: one Dir, label: one Name }        -- ワークスペース。labelは表示名（フォルダの名前と変えられる）
fact places { all disj a, b: Place | a.dir != b.dir and a.label != b.label }

abstract sig Rule {}
one sig Old, New extends Rule {}                   -- 2.49.0 と 2.49.1

pred within[top, d: Dir] { top in d.*up }
-- メインセッションが、フォルダdの中のファイルを、確認なしに作れるか
pred free[r: Rule, d: Dir] {
  within[Project.dir, d]
  no p: Place | within[p.dir, d] and within[Project.dir, p.dir]      -- 中のワークスペースは確認する（fences）
  no p: Place | within[p.dir, Project.dir]
  r = New implies no p: Place | not within[Project.dir, p.dir]
    and some t: Dir | t.up = Project.dir and within[t, d] and t.name in p.label + p.dir.name
}
-- 名前だけを頼りに、dの中へ書いた時、ワークスペースpのつもりだったと言えるか
pred meant[p: Place, d: Dir] { p.label = d.name or p.dir.name = d.name }

-- N1 ワークスペースのつもりのファイルが、確認なしに別のフォルダへできることはない（プロジェクトのフォルダのすぐ下）
assert landsBefore { all p: Place, d: Dir | (meant[p, d] and d != p.dir and d.up = Project.dir) implies not free[Old, d] }
assert landsNow { all p: Place, d: Dir | (meant[p, d] and d != p.dir and not within[Project.dir, p.dir] and d.up = Project.dir) implies not free[New, d] }
-- N2 もっと深い所（docs/api など）や、中にあるワークスペースと同じ名前も含めた時
assert landsDeep { all p: Place, d: Dir | (meant[p, d] and d != p.dir) implies not free[New, d] }
check landsBefore for 6
check landsNow for 6
check landsDeep for 6
run used { some p: Place | not within[Project.dir, p.dir] } for 5
