-- フォルダの重なり: プロジェクトのフォルダ、ワークスペース、既定のフォルダ、作業用コピーの保存先。
-- 元にした仕様: docs/projects.md「プロジェクトのフォルダや既定のフォルダを丸ごと含むフォルダは使えません」、
--               features/ の「プロジェクトのフォルダ」「フォルダの選択」「ワークスペースの追加」。
-- 断る決まりは place.ts（refusal、projectRefusal、overlap、rootRefusal）と settings.ts。
-- 登録や設定の順番で結果が変わらないかを見るため、Alloy 6 の時間を使う。
module folders

sig Dir { up: lone Dir, twin: lone Dir }         -- upは、1つ上のフォルダ。twinは、大文字と小文字だけが違う隣のフォルダ
fact tree { no d: Dir | d in d.^up }
-- 大文字と小文字を区別するPC（Linux）だけにある組。区別しないPC（Windows）では、同じフォルダなので、組はない
fact twins { twin = ~twin and no iden & twin and all d: Dir | some d.twin implies d.twin.up = d.up }
pred within[top, d: Dir] { top in d.*up }         -- dはtopと同じか、その中
pred overlaps[a, b: Dir] { within[a, b] or within[b, a] }

abstract sig Fix {}
one sig FixPlaces extends Fix {}                  -- 登録済みのワークスペースとも比べる
one sig FixInRoot extends Fix {}                  -- 今の仕様: 既定のフォルダの中に作る時にも、ワークスペースと比べる
one sig FixShow extends Fix {}                    -- 今の仕様: 一覧に戻す時にも、ワークスペースと比べる
one sig FixBad extends Fix {}                     -- 今の仕様: 書き方で断る保存先（//から始まるパス）は、保存しない
one sig FixStart extends Fix {}                   -- 今の仕様: 起動の時に指定した既定のフォルダも、アプリ設定と同じに確かめる。断る場所なら、前のままにする（settings.ts startRoot）
one sig FixCase extends Fix {}                    -- 今の仕様: 場所は、そのPCの区別のしかたで比べる（place.ts foldDir）

one sig App { var root: one Dir, var store: one Dir, fix: set Fix }   -- 既定のフォルダ、作業用コピーの保存先
var sig ProjectDir in Dir {}                      -- プロジェクトのフォルダになっているもの
var sig PlaceDir in Dir {}                        -- ワークスペースとして登録したもの
var sig Shelf in Dir {}                           -- 前の版で一覧から外したプロジェクトのフォルダ。重なりを調べる相手に入らない
var lone sig ByStart {}                           -- 今の既定のフォルダは、起動の時に --root で指定したもの

pred holdsPlace[d: Dir] { some p: PlaceDir | within[p, d] and p != d }   -- 登録済みのワークスペースの中か
pred fixed { FixPlaces in App.fix }

pred stay { root' = root and store' = store and ProjectDir' = ProjectDir and PlaceDir' = PlaceDir and ByStart' = ByStart and Shelf' = Shelf }
-- 新しいプロジェクト。フォルダを指定する時（projects.ts #given）と、既定のフォルダの中に作る時（#inRoot）で、確かめることが違う
pred addProject[d: Dir] {
  no p: ProjectDir | overlaps[p, d]
  d.up = App.root
    => (FixInRoot in App.fix and fixed implies not holdsPlace[d])
    else (not within[d, App.root] and not overlaps[App.store, d] and (fixed implies not holdsPlace[d]))
  -- 直す前は、大文字と小文字だけが違うフォルダのプロジェクトがあると、新しく作らずに、そのプロジェクトを開いていた（#recorded）
  (FixCase not in App.fix and some d.twin & ProjectDir) => ProjectDir' = ProjectDir else ProjectDir' = ProjectDir + d
  -- 外してあったフォルダなら、その記録の続きになり、一覧に戻る（#open）
  root' = root and store' = store and PlaceDir' = PlaceDir and ByStart' = ByStart and Shelf' = Shelf - d
}
-- ワークスペースの登録
pred addPlace[d: Dir] {
  not within[d, App.root]
  not overlaps[App.store, d]
  no p: ProjectDir | within[d, p] and d != p
  PlaceDir' = PlaceDir + d
  root' = root and store' = store and ProjectDir' = ProjectDir and ByStart' = ByStart and Shelf' = Shelf
}
-- 既定のフォルダを変える
pred setRoot[d: Dir] {
  not within[App.store, d]
  no p: ProjectDir + Shelf | within[p, d]                 -- 設定は、一覧から外したプロジェクトとも比べる（settings.ts）
  not overlaps[d, App.store]
  fixed implies no p: PlaceDir | within[p, d]
  root' = App -> d and no ByStart'
  store' = store and ProjectDir' = ProjectDir and PlaceDir' = PlaceDir and Shelf' = Shelf
}
-- 起動の時に --root で指定した既定のフォルダ。直す前は、保存先と重ならないことだけを確かめていた（app.ts、settings.ts startRoot）。
-- 断る場所を指定した起動は、前のままで始まるので、何も変えない手（stay）と同じ
pred startRoot[d: Dir] {
  not overlaps[d, App.store]
  FixStart in App.fix implies {
    no p: ProjectDir + Shelf | within[p, d]
    fixed implies no p: PlaceDir | within[p, d]
  }
  root' = App -> d
  FixStart in App.fix => no ByStart' else some ByStart'
  store' = store and ProjectDir' = ProjectDir and PlaceDir' = PlaceDir and Shelf' = Shelf
}
-- 作業用コピーの保存先を変える
pred setStore[d: Dir] {
  not overlaps[d, App.root]
  -- 直す前は、//から始まる書き方だと、プロジェクトやワークスペースと比べずに保存していた（settings.ts）。Linuxでは、同じフォルダを指す
  FixBad in App.fix implies {
    no p: ProjectDir + Shelf | overlaps[p, d]
    fixed implies no p: PlaceDir | overlaps[p, d]
  }
  store' = App -> d
  root' = root and ProjectDir' = ProjectDir and PlaceDir' = PlaceDir and ByStart' = ByStart and Shelf' = Shelf
}
-- 前の版で、プロジェクトを一覧から外した
pred shelve[d: Dir] {
  d in ProjectDir and ProjectDir' = ProjectDir - d and Shelf' = Shelf + d
  root' = root and store' = store and PlaceDir' = PlaceDir and ByStart' = ByStart
}
-- 一覧に戻す（projects.ts showProject）
pred show[d: Dir] {
  d in Shelf and no p: ProjectDir | overlaps[p, d]
  FixShow in App.fix and fixed implies not holdsPlace[d]
  ProjectDir' = ProjectDir + d and Shelf' = Shelf - d
  root' = root and store' = store and PlaceDir' = PlaceDir and ByStart' = ByStart
}
fact trace {
  no ProjectDir and no PlaceDir and no ByStart and no Shelf
  not overlaps[App.root, App.store]
  always (stay or some d: Dir | addProject[d] or addPlace[d] or setRoot[d] or startRoot[d] or setStore[d] or shelve[d] or show[d])
}

-- F1 プロジェクトどうしは重ならない
pred apart { all disj a, b: ProjectDir | not overlaps[a, b] }
-- F2 ワークスペースは、ほかのプロジェクトのフォルダを丸ごと含まない
pred noSwallow { no w: PlaceDir, p: ProjectDir | within[w, p] and w != p }
-- F3 ワークスペースは、既定のフォルダを丸ごと含まない。直す前の仕様では、起動の時に指定した既定のフォルダは除く
pred rootFree { no ByStart implies no w: PlaceDir | within[w, App.root] }
-- F4 作業用コピーの保存先は、ワークスペースと重ならない
pred storeFree { no w: PlaceDir | overlaps[w, App.store] }

-- F4b 作業用コピーの保存先は、プロジェクトのフォルダとも重ならない
pred storeClear { no p: ProjectDir | overlaps[p, App.store] }
-- F5 プロジェクトは、指定したフォルダにできる
pred asAsked { all d: Dir | addProject[d] implies d in ProjectDir' }

assert projectsApart { always apart }
assert neverSwallowBefore { FixPlaces not in App.fix implies always noSwallow }
assert rootNotInsideBefore { FixPlaces not in App.fix implies always rootFree }
-- 直す前は、起動の時に指定した既定のフォルダを、ワークスペースの中でも受け付けていた
assert rootStartBefore { App.fix = Fix - FixStart implies always no w: PlaceDir | within[w, App.root] }
-- 既定のフォルダがワークスペースの中になるのは、起動の時の指定だけだった
assert inRootBefore { App.fix = Fix - FixInRoot - FixStart implies always noSwallow }
assert storeApartBefore { FixPlaces not in App.fix implies always storeFree }
assert showBefore { App.fix = Fix - FixShow implies always noSwallow }
assert storeBadBefore { App.fix = FixPlaces + FixCase implies always (storeFree and storeClear) }
assert asAskedBefore { App.fix = FixPlaces + FixBad implies always asAsked }
assert allNow { App.fix = Fix implies always (apart and noSwallow and rootFree and no ByStart and storeFree and storeClear and asAsked) }

check projectsApart for 6 but 7 steps
check neverSwallowBefore for 6 but 7 steps
check rootNotInsideBefore for 6 but 7 steps
check storeApartBefore for 6 but 7 steps
check rootStartBefore for 6 but 7 steps
check inRootBefore for 6 but 7 steps
check showBefore for 6 but 7 steps
check storeBadBefore for 6 but 7 steps
check asAskedBefore for 6 but 7 steps
check allNow for 6 but 7 steps
run used { eventually (#ProjectDir = 2 and some PlaceDir) } for 6 but 7 steps
