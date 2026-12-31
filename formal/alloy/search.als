-- Claude Codeの探す道具（Glob、Grep）: 判断に使う場所と、実際に探す場所。
-- 元にした仕様: docs/permissions.md（フォルダの中を読むだけなら聞かない。外は確認する）。
-- 判断は translate.ts toolOf（pathだけを見る）と inside.ts（フォルダそのものは「中」に数えない）に合わせた。
-- 今は、言葉の行き先も見て、フォルダそのものも「中」に数える。直す前と今の両方を調べる。
-- 読み取りを拒否か確認にしたルールと、探す範囲の重なりも調べる（policy.ts judgePlain、rules.ts searchRule）。
module search

sig Dir { up: lone Dir }
fact { no d: Dir | d in d.^up }
one sig Root in Dir {}                 -- 作業のフォルダ
pred within[top, d: Dir] { top in d.*up }

-- 1回の求め。pathを読み違えることもある（「~」は、作業のフォルダの中の名前に見える）
sig Req {
  read: one Dir,                       -- アプリが、pathの指す所だと思うフォルダ
  path: one Dir,                       -- 道具が、実際に始めるフォルダ
  pattern: lone Dir                    -- 探す言葉が、絶対の場所か「..」で始まる時の、行き先
}
sig Tilde in Req {}
fact { all r: Req - Tilde | r.read = r.path
       all r: Tilde | within[Root, r.read] and r.read != Root }
fun real[r: Req]: Dir { some r.pattern => r.pattern else r.path }

pred freeBefore[r: Req] { within[Root, r.read] and r.read != Root }
-- 今の仕様: 言葉の行き先と「~」も場所として読み、フォルダそのものも「中」に数える
pred freeNow[r: Req] { within[Root, real[r]] }

-- G1 外を探す時は、必ず確認する
assert outsideAsksBefore { all r: Req | not within[Root, real[r]] implies not freeBefore[r] }
-- G2 フォルダの中を探すだけなら、聞かない
assert insideFreeBefore { all r: Req | within[Root, real[r]] implies freeBefore[r] }
assert bothNow { all r: Req | within[Root, real[r]] iff freeNow[r] }

-- 読み取りを拒否か確認にしたルール。探す道具は、フォルダを指して届くので、中のファイルに合うルールは、フォルダの名前だけでは見つからない
sig Rule {
  hits: set Dir,                       -- ルールが合う、ファイルかフォルダ
  anchor: lone Dir                     -- 完全なパスで書いたパターンの、初めの決まったフォルダ。ほかの書き方は、どの深さにも合う
}
fact { all u: Rule | some u.anchor implies all h: u.hits | within[u.anchor, h] }
-- 探す範囲（始めるフォルダと、その下）に、ルールの合うものがあるか、ルールの合うフォルダの中を探す
pred touches[r: Req, u: Rule] { some h: u.hits | within[real[r], h] or within[h, real[r]] }
-- 直す前: ルールは、始めるフォルダの名前にだけ当てはめた。作業のフォルダそのものを探す時だけ、ルールが1つでもあれば確認した
pred heldBefore[r: Req] { real[r] in Rule.hits or (real[r] = Root and some Rule) }
-- 今: 完全なパスで書いていないルールは、いつも当たるとみなす。完全なパスなら、決まったフォルダと、探す所が上下に重なる時
pred heldNow[r: Req] { some u: Rule | no u.anchor or within[u.anchor, real[r]] or within[real[r], u.anchor] }

-- G3 読むのを拒否か確認にしたものを探すかもしれない時は、聞かずには動かさない
assert ruleHeldBefore { all r: Req, u: Rule | touches[r, u] implies heldBefore[r] }
assert ruleHeld { all r: Req, u: Rule | touches[r, u] implies heldNow[r] }
-- G4 読み取りのルールがなければ、ルールのために聞くことはない
assert noRuleNoAsk { no Rule implies no r: Req | heldNow[r] }
check ruleHeldBefore for 5
check ruleHeld for 5
check noRuleNoAsk for 5
check outsideAsksBefore for 5
check insideFreeBefore for 5
check bothNow for 5
run used { some r: Req | freeBefore[r] and some r.pattern } for 5
