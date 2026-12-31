-- Claude Codeの探す道具（Glob、Grep）: 判断に使う場所と、実際に探す場所。
-- 元にした仕様: docs/permissions.md（フォルダの中を読むだけなら聞かない。外は確認する）。
-- 判断は translate.ts toolOf（pathだけを見る）と inside.ts（フォルダそのものは「中」に数えない）に合わせた。
-- 今は、言葉の行き先も見て、フォルダそのものも「中」に数える。直す前と今の両方を調べる。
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
check outsideAsksBefore for 5
check insideFreeBefore for 5
check bothNow for 5
run used { some r: Req | freeBefore[r] and some r.pattern } for 5
