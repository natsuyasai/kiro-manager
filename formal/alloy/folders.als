-- フォルダの重なり: プロジェクトのフォルダ、ワークスペース、既定のフォルダ、作業用コピーの保存先。
-- 元にした仕様: docs/projects.md「プロジェクトのフォルダや既定のフォルダを丸ごと含むフォルダは使えません」、
--               features/ の「プロジェクトのフォルダ」「フォルダの選択」「ワークスペースの追加」。
-- 断る決まりは place.ts（refusal、projectRefusal、overlap、rootRefusal）と settings.ts。
-- 登録や設定の順番で結果が変わらないかを見るため、Alloy 6 の時間を使う。
module folders

sig Dir { up: lone Dir }                         -- upは、1つ上のフォルダ
fact tree { no d: Dir | d in d.^up }
pred within[top, d: Dir] { top in d.*up }         -- dはtopと同じか、その中
pred overlaps[a, b: Dir] { within[a, b] or within[b, a] }

abstract sig Fix {}
one sig FixPlaces extends Fix {}                  -- 今の仕様: 登録済みのワークスペースとも比べる

one sig App { var root: one Dir, var store: one Dir, fix: lone Fix }   -- 既定のフォルダ、作業用コピーの保存先
var sig ProjectDir in Dir {}                      -- プロジェクトのフォルダになっているもの
var sig PlaceDir in Dir {}                        -- ワークスペースとして登録したもの

pred holdsPlace[d: Dir] { some p: PlaceDir | within[p, d] and p != d }   -- 登録済みのワークスペースの中か
pred fixed { some App.fix }

pred stay { root' = root and store' = store and ProjectDir' = ProjectDir and PlaceDir' = PlaceDir }
-- 新しいプロジェクト
pred addProject[d: Dir] {
  no p: ProjectDir | overlaps[p, d]
  not within[d, App.root]
  not overlaps[App.store, d]
  fixed implies not holdsPlace[d]
  ProjectDir' = ProjectDir + d
  root' = root and store' = store and PlaceDir' = PlaceDir
}
-- ワークスペースの登録
pred addPlace[d: Dir] {
  not within[d, App.root]
  not overlaps[App.store, d]
  no p: ProjectDir | within[d, p] and d != p
  PlaceDir' = PlaceDir + d
  root' = root and store' = store and ProjectDir' = ProjectDir
}
-- 既定のフォルダを変える
pred setRoot[d: Dir] {
  not within[App.store, d]
  no p: ProjectDir | within[p, d]
  not overlaps[d, App.store]
  fixed implies no p: PlaceDir | within[p, d]
  root' = App -> d
  store' = store and ProjectDir' = ProjectDir and PlaceDir' = PlaceDir
}
-- 作業用コピーの保存先を変える
pred setStore[d: Dir] {
  no p: ProjectDir | overlaps[p, d]
  not overlaps[d, App.root]
  fixed implies no p: PlaceDir | overlaps[p, d]
  store' = App -> d
  root' = root and ProjectDir' = ProjectDir and PlaceDir' = PlaceDir
}
fact trace {
  no ProjectDir and no PlaceDir
  not overlaps[App.root, App.store]
  always (stay or some d: Dir | addProject[d] or addPlace[d] or setRoot[d] or setStore[d])
}

-- F1 プロジェクトどうしは重ならない
pred apart { all disj a, b: ProjectDir | not overlaps[a, b] }
-- F2 ワークスペースは、ほかのプロジェクトのフォルダを丸ごと含まない
pred noSwallow { no w: PlaceDir, p: ProjectDir | within[w, p] and w != p }
-- F3 ワークスペースは、既定のフォルダを丸ごと含まない
pred rootFree { no w: PlaceDir | within[w, App.root] }
-- F4 作業用コピーの保存先は、ワークスペースと重ならない
pred storeFree { no w: PlaceDir | overlaps[w, App.store] }

assert projectsApart { always apart }
assert neverSwallowBefore { no App.fix implies always noSwallow }
assert rootNotInsideBefore { no App.fix implies always rootFree }
assert storeApartBefore { no App.fix implies always storeFree }
assert allNow { fixed implies always (apart and noSwallow and rootFree and storeFree) }

check projectsApart for 6 but 7 steps
check neverSwallowBefore for 6 but 7 steps
check rootNotInsideBefore for 6 but 7 steps
check storeApartBefore for 6 but 7 steps
check allNow for 6 but 7 steps
run used { eventually (#ProjectDir = 2 and some PlaceDir) } for 6 but 7 steps
