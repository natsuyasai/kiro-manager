-- ワークスペースに頼んだファイルが、どこにできるか。
-- 元にした仕様: docs/usage.md（ワークスペースの作業に任せる）。
--   名前だけで伝えたワークスペースのつもりのファイルが、プロジェクトのフォルダの中の、同じ名前のフォルダにできてはいけない。
-- 2.49.0の判定（own.ts fences、policy.ts mixing）、2.49.1で足した判定（namesakes.ts）、今の判定（own.ts namesakes）を比べる。
-- 利用者が「使ってよい」と答えたフォルダ（Project.namesakes）は、入れていない。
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
one sig Old, Mid, New extends Rule {}              -- 2.49.0、2.49.1から2.56.0、今

pred within[top, d: Dir] { top in d.*up }
pred overlaps[a, b: Dir] { within[a, b] or within[b, a] }
-- メインセッションが直接変えると確認になる所（own.ts fences）。中のワークスペースか、ワークスペースの中にあるプロジェクトのフォルダ
pred fence[f: Dir] {
  some q: Place | (within[Project.dir, q.dir] and f = q.dir) or (within[q.dir, Project.dir] and f = Project.dir)
}
-- プロジェクトのフォルダのすぐ下の、ワークスペースと同じ名前の別のフォルダ（own.ts namesakes）
pred sake[r: Rule, t: Dir] {
  some p: Place {
    t.up = Project.dir and t.name in p.label + p.dir.name
    not overlaps[p.dir, t]                                           -- ワークスペースそのものか、それを含むフォルダは別のフォルダではない
    r = Mid implies no f: Dir | fence[f] and overlaps[f, t]          -- 2.56.0まで: どのワークスペースと重なっても外していた
    r = New implies no f: Dir | fence[f] and within[f, t]            -- 今: ほかのワークスペースの中だけを外す（そこで確認する）
  }
}
-- メインセッションが、フォルダdの中のファイルを、確認なしに作れるか（policy.ts mixing、namesakes.ts strayFile）
pred free[r: Rule, d: Dir] {
  within[Project.dir, d]
  no f: Dir | fence[f] and within[f, d]
  r != Old implies no t: Dir | sake[r, t] and within[t, d]
}
-- 名前だけを頼りに、dの中へ書いた時、ワークスペースpのつもりだったと言えるか
pred meant[p: Place, d: Dir] { p.label = d.name or p.dir.name = d.name }

-- N1 ワークスペースのつもりのファイルが、確認なしに別のフォルダへできることはない（プロジェクトのフォルダのすぐ下）
assert landsBefore { all p: Place, d: Dir | (meant[p, d] and d != p.dir and d.up = Project.dir) implies not free[Old, d] }
-- N1b 同じ名前のフォルダの中に、ほかのワークスペースがあっても同じ（docs の外にワークスペース「docs」、中に docs/x）
assert landsFencedBefore { all p: Place, d: Dir | (meant[p, d] and d != p.dir and not within[Project.dir, p.dir] and d.up = Project.dir) implies not free[Mid, d] }
assert landsNow { all p: Place, d: Dir | (meant[p, d] and d != p.dir and not within[Project.dir, p.dir] and d.up = Project.dir) implies not free[New, d] }
-- N2 もっと深い所（docs/api など）や、中にあるワークスペースと同じ名前も含めた時
assert landsDeep { all p: Place, d: Dir | (meant[p, d] and d != p.dir) implies not free[New, d] }
check landsBefore for 6
check landsFencedBefore for 6
check landsNow for 6
check landsDeep for 6
run used { some p: Place | not within[Project.dir, p.dir] } for 5
