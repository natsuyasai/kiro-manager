<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Kiroセッション管理ツール設計案</title>
<meta name="claude:search" content="Kiro CLIの複数の作業セッションを1つのメインセッションから管理する、Windows向けの、MCPを使わないGUIツールの設計。フロントとバックが別リポジトリの構成を例に、受け渡し方式の比較、構成図、順序図、状態遷移、画面の例、失敗時の扱い、確かめる順番を示す。コバルト色の帯と白地、ライトとダークの切り替え付き。">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=Noto+Sans+JP:wght@400;600;700&family=Space+Grotesk:wght@600&display=swap">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#0a0d18);--ink:light-dark(#0b0d14,#eef1fb);--mut:light-dark(#4a5065,#aab2cc);--zone:light-dark(#eef2ff,#141a30);--line:light-dark(#c3cbe6,#333d63);--co:light-dark(#1240e0,#2f5bff);--f:light-dark(#dfe7ff,#1b2f78);--fl:light-dark(#1240e0,#8fa8ff);--k:light-dark(#ffe0ee,#5d1640);--kl:light-dark(#b30f5c,#ff8fc2);--x:light-dark(#ffe45c,#ffe45c)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}html{scroll-padding-top:16px}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.7 Inter,"Noto Sans JP","Hiragino Sans",sans-serif;overflow-x:clip;line-break:strict}
h1,h2,h3{font-family:"Space Grotesk","Noto Sans JP","Hiragino Sans",sans-serif;font-weight:700;line-height:1.3;margin:0 0 6px;text-wrap:balance;word-break:auto-phrase}
h1{font-size:clamp(28px,4.6vw,46px);line-height:1.2}h2{font-size:clamp(23px,3vw,32px);margin-bottom:14px}h3{font-size:18px}
p{margin:0 0 14px;max-width:44em}
.band{padding:clamp(32px,5vw,64px) max(5vw,16px)}.band>*{max-width:1160px;margin-inline:auto}.z1{background:var(--zone)}
.top{background:var(--co);color:#fff;padding-block:14px clamp(28px,4vw,52px)}
.bar{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:20px;font-size:14px}
button{font:600 15px/1.2 inherit;font-family:inherit;flex:none;white-space:nowrap;min-height:44px;padding:8px 16px;border-radius:6px;border:1.5px solid currentColor;background:none;color:inherit;cursor:pointer}
button:focus-visible,a:focus-visible{outline:3px solid var(--x);outline-offset:2px}
.g{display:grid;grid-template-columns:minmax(0,1fr);gap:28px;align-items:center}
@media(min-width:820px){.g{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:48px}.g.top2{align-items:start}}
.top p{font-size:17px}.panel{background:var(--bg);color:var(--ink);border-radius:10px;padding:14px}
svg{display:block;width:100%;max-width:500px;height:auto;margin-inline:auto}img{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:8px}
figure{margin:0}figcaption{font-size:14px;color:var(--mut);margin-top:10px;text-align:center}
svg text{font-family:Inter,"Noto Sans JP","Hiragino Sans",sans-serif;fill:var(--ink)}.tb{font-size:14px;font-weight:600}.ts{font-size:12.5px}
.b{fill:var(--bg);stroke:var(--ink);stroke-width:1.4}.b.f{fill:var(--f);stroke:var(--fl)}.b.k{fill:var(--k);stroke:var(--kl)}.b.d{stroke-dasharray:4 3;fill:var(--bg)}.b.m{fill:var(--ink)}svg text.m{fill:var(--bg)}.b.x{fill:var(--x);stroke:light-dark(#0b0d14,#ffe45c)}svg text.x{fill:#0b0d14}
.z{fill:var(--zone);stroke:var(--line)}.bd{fill:var(--zone)}.z1 .bd,.z1 .z{fill:var(--bg)}
.ar{stroke:var(--ink);stroke-width:1.5;fill:none}.dash{stroke-dasharray:4 3}.ll{stroke:var(--line);stroke-width:1.5;stroke-dasharray:3 4}
.halo{paint-order:stroke;stroke:var(--bg);stroke-width:5px}.z1 .halo{stroke:var(--zone)}
nav{display:flex;gap:4px;overflow-x:auto;padding:6px max(5vw,16px);border-bottom:1px solid var(--line)}nav a{flex:none;padding:10px;color:var(--ink);font-size:14px;text-decoration:none}nav a:hover{text-decoration:underline}
table{border-collapse:collapse;width:100%;font-size:15px}th,td{text-align:start;padding:10px;border-bottom:1px solid var(--line);vertical-align:top}
.cov{table-layout:fixed;font-size:14px}.cov th:first-child{width:30%}.cov td,.cov thead th{text-align:center}.cov th,.cov td{padding:10px 4px;overflow-wrap:anywhere}
.y{background:var(--co);color:#fff;font-weight:600}.p{background:var(--f)}.q{color:var(--mut)}.no{background:var(--x);color:#0b0d14;font-weight:600}.w{border-inline:1.5px dashed var(--line)}
.c{font-size:13px;padding:1px 7px;border-radius:4px;white-space:nowrap;font-weight:600;display:inline-block}.ok{background:var(--co);color:#fff}.inf{border:1.5px solid var(--fl)}.un{background:var(--x);color:#0b0d14}
.r{list-style:none;margin:0;padding:0}.r li{display:grid;grid-template-columns:36px minmax(0,1fr) auto;gap:12px;padding:16px 0;border-top:1px solid var(--line)}.r p{margin:4px 0 0;font-size:15px}.l{font:600 24px/1.2 "Space Grotesk"}.tag{align-self:start;font-size:13px;padding:3px 8px;border:1.5px solid var(--line);border-radius:4px;white-space:nowrap}.best .tag{background:var(--co);color:#fff;border-color:var(--co)}.best2 .tag{border-color:var(--fl)}
@media(max-width:520px){.r li{grid-template-columns:28px minmax(0,1fr)}.tag{grid-column:2;justify-self:start}}
ol,ul{padding-inline-start:1.4em;margin:0 0 14px}li{margin-bottom:6px}
a{color:var(--fl)}.src{columns:2 280px;list-style:none;padding:0;font-size:14px}.src li{break-inside:avoid;margin-bottom:8px}.src span{color:var(--mut)}
.steps{display:grid;gap:0;grid-template-columns:minmax(0,1fr);padding:0;list-style:none}@media(min-width:820px){.steps{grid-template-columns:repeat(3,minmax(0,1fr))}}.steps>li{padding:20px;border:1px solid var(--line);margin:0}.steps>li:nth-child(2){background:var(--co);color:#fff;border-color:var(--co)}.steps ul{padding-inline-start:1.2em;margin:8px 0 0;font-size:15px}.steps ul li{all:revert;margin-bottom:6px}
code{font-size:.92em;background:var(--zone);padding:1px 5px;border-radius:4px;overflow-wrap:anywhere}.z1 code{background:var(--bg)}
.z1 pre{background:var(--bg)}
/* 画面の例 */
.app{border:1.5px solid var(--ink);border-radius:12px;overflow:hidden;background:var(--bg);display:grid;grid-template-columns:minmax(0,1fr);max-width:1160px}
.app>div{padding:14px}.hd{background:var(--ink);color:var(--bg);display:flex;justify-content:space-between;gap:10px;font-size:14px;flex-wrap:wrap}
@media(min-width:820px){.app{grid-template-columns:300px minmax(0,1fr) 300px}.hd{grid-column:1/-1}.mid{border-inline:1px solid var(--line)}}
@media(max-width:819px){.mid,.rt{border-top:1px solid var(--line)}}
.app h3{font-size:15px;margin-bottom:8px}.w1{white-space:normal;display:block;width:100%;text-align:start;border:1.5px solid var(--line);margin-bottom:8px;font-weight:400;font-size:14px;line-height:1.5}.w1 b{display:block}.w1[aria-pressed=true]{border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}.w1 i{font-style:normal;padding:0 6px;border-radius:3px;background:var(--zone)}.w1 i.x{background:var(--x);color:#0b0d14}
.msg{background:var(--zone);border-radius:8px;padding:10px 12px;margin-bottom:8px;font-size:14px;line-height:1.6}.me{background:var(--co);color:#fff;margin-inline-start:18%}
.ask{border:2px solid var(--ink);border-radius:8px;padding:12px;font-size:14px}.ask p{margin-bottom:8px}.ask div{display:flex;gap:8px;flex-wrap:wrap}.ask .go{background:var(--ink);color:var(--bg)}
pre{overflow-x:auto;background:var(--zone);padding:10px;border-radius:6px;font-size:13px;line-height:1.6;margin:0}
.note{font-size:14px;color:var(--mut)}
@media(max-width:600px){.stack thead{display:none}.stack tr{display:block;padding-block:12px;border-bottom:1px solid var(--line)}.stack td{display:block;border:0;padding:3px 0}.stack td:first-child{font-weight:700;font-size:17px}.stack td:nth-child(n+2)::before{content:attr(data-l);display:block;font-size:13px;color:var(--mut)}}
</style></head><body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><marker id="h" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" style="fill:var(--ink)"/></marker><marker id="h2" viewBox="0 0 8 8" refX="1" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M8 0L0 4L8 8z" style="fill:var(--ink)"/></marker></defs></svg>
<header class="band top"><div class="bar"><span>Kiro CLI・Windows向け設計案</span><button id="th" type="button">テーマを切り替え</button></div>
<div class="g"><div><h1>1つのメインセッションから、PCのいろいろなフォルダのKiroに作業を依頼します</h1>
<p style="margin-top:18px">プロジェクトごとにメインセッションが1つあり、そこから任意のフォルダで作業用セッションを始めます。Gitのないフォルダも使えます。</p>
<p>MCPは使わず、公式の口（ACP）と返答文だけで受け渡します。</p>
<p>練習、サンプル、自分のフォルダの順に試せます。Windowsと本物のKiroでの通しの動作は {{UN}} です。</p></div>
<div class="panel">{{FORM}}</div></div></header>
<nav aria-label="目次"><a href="#any">プロジェクトとワークスペース</a><a href="#plain">Gitなし</a><a href="#nomcp">MCPなしの影響</a><a href="#hand">受け渡し</a><a href="#kiro">.kiroの扱い</a><a href="#flow">両repoの変更</a><a href="#arch">構成</a><a href="#v1">今の版</a><a href="#ui">画面</a><a href="#state">状態</a><a href="#win">Windows</a><a href="#fail">失敗と再開</a><a href="#msg">形式と保存</a><a href="#verify">試したこと</a><a href="#wf">ワークフロー</a><a href="#ask">残り</a><a href="#proof">確度と出典</a></nav>

<section class="band z1" id="any"><h2>プロジェクトごとに分け、どのフォルダにも作業を依頼する</h2>
<table class="stack"><thead><tr><th>項目</th><th>決めたこと</th><th>理由</th></tr></thead><tbody>
<tr><td>同時に動くメインセッション</td><td>プロジェクトの数だけ動かせる。常に起動しておくKiroは3つまでで、使っていない順に止め、次は記録から引き継ぐ</td><td>止めても続きから話せ、PCとクレジットの負担を抑えられる</td></tr>
<tr><td>同時に動く作業</td><td>全プロジェクトを合わせて1〜4つ。初めは2つ</td><td>どのプロジェクトも同じPCとクレジットを使うため</td></tr>
<tr><td>確認が必要なもの</td><td>最初の画面に、全プロジェクトの分を待ち時間の長い順に並べる。上の切り替えにも件数を出す</td><td>別のプロジェクトを見ていても見落とさないため</td></tr>
<tr><td>アプリを終了した時</td><td>動いていたものは、プロジェクトごとに「停止」で残す。勝手に再開しない</td><td>変更が二重になるのを防ぐため</td></tr>
<tr><td>進め方</td><td>契約を先に決める、1つのワークスペースで進める、多くのワークスペースで並行する、調べるだけ、から選べる。どれにするかはメインセッションが提案し、あなたが確かめる</td><td>API契約の流れは2つのrepoに合わせた形で、全部の仕事には合わないため</td></tr>
<tr><td>同じrepoの複数の作業</td><td>作業ごとに別のworktreeを作る。前の作業の続きなら、同じworktreeを使う</td><td>互いに上書きしないため</td></tr>
<tr><td>調べるだけの作業</td><td>ファイルの変更は自動で拒否する。元のフォルダをそのまま読む</td><td>バックアップもworktreeも要らず、今の中身を見られる</td></tr>
<tr><td>準備とテストのコマンド</td><td>初めてのワークスペースを許可する時に、package.jsonなどから見つけた案を見せる。直すか空にでき、ワークスペースごとに覚える</td><td>前もって登録しなくても使えるように</td></tr>
<tr><td>許可の範囲</td><td>ワークスペースの許可はそのプロジェクトだけ。コマンドの「聞かない」は、その作業の間だけ</td><td>別の仕事に許可が広がらないため</td></tr></tbody></table>
<div class="g top2" style="margin-top:28px"><div><h3>使えないフォルダ</h3><ul><li>ドライブの直下、Windowsとプログラムのフォルダ</li><li>ユーザーフォルダそのもの（その中のフォルダは使える）</li><li>ネットワーク上のフォルダ</li><li>.git、.ssh、.aws、.kiroの中</li><li>このアプリの記録、作業用コピー、ほかのプロジェクトのフォルダ</li></ul><p>リンクは行き先を調べ、実際のパスを見せてから聞きます。</p></div><div><h3>注意を見せて確認するフォルダ</h3><ul><li>repoの中のフォルダ: repo全体の作業用コピーを作り、そのフォルダで始める</li><li>コミットしていない変更があるrepo: 作業用コピーに入らないことを伝える</li><li>中に別のrepoがある、OneDriveの中にある</li></ul><h3>プロジェクトの2つの名前</h3><p><b>表示名:</b> このアプリの中で見せる名前。いつでも変えられ、フォルダは変わりません。</p><p><b>フォルダ名:</b> 表示名から案を作り、自分で直せます。Windowsで使えない記号や、CONやNULなどの名前は、入力の時に知らせます。</p><p>後からフォルダ名を変える時は、先にメインセッションと作業を止めます。「一覧から外す」では、フォルダを消しません。</p></div></div>
<h3 style="margin-top:28px">前の版の記録は引き継がず、新しく始める</h3><p>記録の形が大きく変わるためです。前の版の記録、ブランチ、作業フォルダは消さずに残します。</p></section>

<section class="band" id="plain"><h2>Gitのないフォルダでは、開始の前にバックアップを作成する</h2>
<div class="g top2">{{PLAIN}}<div><h3>自動で許可するのは、元に戻せる編集だけ</h3><p>バックアップ済みのファイルと、新しいファイルの編集だけです。ほかの人やプログラムが途中で変えたファイルは、必ず聞きます。</p><h3>誰が変えたか分からないものは、分けて見せる</h3><p>Kiroの編集機能を通らなかった変更は、コマンドによるものか、あなたが変えたものかを見分けられません。別の一覧にして、初めは戻す対象に入れません。</p><h3>戻す前に、今の中身もバックアップする</h3><p>戻した後で気が変わっても、もう一度戻せます。</p><h3>守れないもの</h3><ul><li>1つ20MBを超えるファイル。名前を先に見せる</li><li>node_modulesなど、作り直せるフォルダ</li><li>フォルダの外で、コマンドがしたこと</li></ul><h3>同時に書くのは1つだけ</h3><p>同じワークスペースと、その上下のフォルダでは、書く作業を同時に動かしません。</p><h3>バックアップしたものは、勝手に消さない</h3><p>削除るまで残し、使っている大きさを設定に出します。</p></div></div></section>

<section class="band" id="nomcp"><h2>MCPを使わなくても、ACPと承認の仕組みは使える</h2>
<div class="g top2"><div><table class="stack"><thead><tr><th>項目</th><th>MCPなしで使えるか</th></tr></thead><tbody>
<tr><td>セッションの起動と会話</td><td>{{OK}} ACPの仕様とKiroの例に、MCPの一覧を空で渡す形があります。Bugyoの開発記録でも、空のまま起動して会話できています（CLI 2.11.1）</td></tr>
<tr><td>許可の求めと返答</td><td>{{OK}} MCPとは別の仕組みです</td></tr>
<tr><td>ファイル編集、シェル、検索</td><td>{{INF}} 権限の一覧で、MCPとは別の組み込み機能に分かれています</td></tr>
<tr><td>管理者がMCPを切った時のACP</td><td>{{UN}} 公式ページに説明がありません</td></tr></tbody></table></div>
<div><h3>管理者のルールで止まりうるもの</h3><p>管理者は、シェル、ファイルの書き込み、Web検索などを禁止か要確認にできます。許可が重なっても、禁止が必ず勝ちます。</p><p>APIキーの発行は初期状態で禁止です。この設計は普段のサインインを使うので、要りません。</p><p>ACPや、別のプログラムからCLIを動かすことを止める設定は、公式ページには見当たりませんでした {{INF}}。設定がないことは、許可されていることとは別です。</p></div></div>
<h3 style="margin-top:32px">既存のツールと比べる</h3>{{COV}}
<div class="g top2" style="margin-top:20px"><p>Kiro Crewは、自前のMCPサーバーを中心に動く作りなので、この設計の対象から外しました。kmuxは文書にMCPが必要とは書かれていません。</p><p>Bugyoは画面、承認、worktreeを備え、Apache 2.0で公開されています。ただ、メインセッションが作業を起動する機能はなく、7月で更新が止まり、古いCLI向けです。土台にはせず、ACPの記録を参考にします。</p></div></section>

<section class="band z1" id="hand"><h2>報告は返答の最後の枠で受け取り、このアプリが検査する</h2>
<div class="g top2">{{HAND}}<div><h3>質問もこの形で足りる理由</h3><p>作業は質問を枠に書いて、そこで応答を終えます。答えは次の指示として届くので、途中で割り込む仕組みが要りません。</p><h3>誤って読まない工夫</h3><p>枠には、このアプリが毎回変える合言葉を入れさせます。ファイルの中に似た枠があっても、合言葉が違うので拾いません。</p><h3>枠が決めないこと</h3><p>「完了」と書かれても、完了にはしません。テストと差分はこのアプリが自分で調べます。</p></div></div>
<h3 style="margin-top:32px">5つの方式の比較</h3><ul class="r">{{ROUTES}}</ul></section>

<section class="band" id="kiro"><h2>各repoで起動すれば、それぞれの.kiroが効く</h2><p class="note">ここから下のフロントとバックの話は、2つのrepoで使う時の例です。ワークスペースの数も種類も決まっていません。</p>
<div class="g">{{IDE}}{{TWO}}</div>
<div style="margin-top:32px">{{KIRO}}</div>
<div class="g top2" style="margin-top:28px"><div><h3>メインセッションは2つの.kiroをどう見るか</h3><p>このアプリが両方の.kiroからsteeringとspecの一覧を作り、メインセッションへの最初の指示に入れます。メインセッションはコードを書きません。</p><p>CLIには複数フォルダをまとめて開く機能がまだありません。要望は受付済みで、未対応です。</p></div>
<div><h3>IDEのマルチルートとの違い</h3><ul><li><b>1つの会話で両方を直すこと:</b> メインセッションと2つの作業への分担に変わります。</li><li><b>両repoを横断する索引検索:</b> 各作業は自分のrepoだけを調べます。</li></ul><p>.kiroを両方効かせる目的だけなら、大きな穴はなさそうです {{INF}}。</p></div></div></section>

<section class="band z1" id="flow"><h2>進め方の例: 両方にまたがる変更は、API契約を先に固める</h2>
<div class="g top2">{{SEQ}}<div><h3>受け渡し</h3><p>矢印はすべてこのアプリを通ります。作業どうしは直接話しません。</p><h3>契約の持ち主</h3><p>契約（OpenAPIなどの定義ファイル）は、APIを提供するバック側が持ちます。フロントには、承認済みのコピーとコミット番号を渡します。</p><h3>途中で変えたくなったら</h3><p>両方を止めて1に戻ります。</p><h3>確かめ方</h3><p>登録したテストをこのアプリが両repoで実行し、使った契約の番号が同じかも比べます。</p><h3>マージの順番</h3><p>項目の追加なら、バック、フロントの順です。項目の削除なら逆にします。</p></div></div></section>

<section class="band" id="arch"><h2>このアプリが、すべての連絡と記録を引き受ける</h2>
<div class="g top2">{{ARCH}}<div><table class="stack"><thead><tr><th>やること</th><th>仕組み</th></tr></thead><tbody>
<tr><td>作業を始める</td><td>メインセッションが枠に「開始」を書く。あなたが分担を承認すると、このアプリが対象repoでCLIを起動し、<code>session/new</code>で会話を作る</td></tr>
<tr><td>指示、回答を送る</td><td>応答が終わってから<code>session/prompt</code>で送る。急ぐ時は、止めてから再開する</td></tr>
<tr><td>報告、質問を受ける</td><td>応答の最後の枠を読む</td></tr>
<tr><td>メインセッションに知らせる</td><td>届いた報告をまとめ、メインセッションの手が空いた時に次の指示として渡す</td></tr>
<tr><td>承認する</td><td>Kiroが示した選択肢だけを画面に出し、選んだ答えを返す</td></tr></tbody></table>
<p class="note" style="margin-top:14px">TypeScriptとReactで書き、ビルド済みのファイルにまとめます。使うPCに要るのはNode.js（22.13以上）とGitとKiroだけです。記録には、Node.jsに入っているSQLiteを使います。画面はブラウザーで開き、自分のPCの中だけで動きます。</p></div></div></section>

<section class="band z1" id="v1"><h2>今の版で、依頼から確かめるところまで通せる</h2>
<ol class="steps"><li><h3>入っているもの</h3><ul><li>名前つきのプロジェクトと、任意のフォルダでの作業</li><li>ワークスペースの許可、案の承認、許可の求め、質問への回答</li><li>Gitありはworktree、Gitなしは変更前のバックアップ</li><li>差分、テストの結果、選んだファイルの取り消し</li><li>止めた作業の再開と、削除</li></ul></li><li><h3>できたと言える条件</h3><ul><li>2つのrepoの変更と、Gitなしのフォルダの変更を、画面だけで最後まで進められる</li><li>それぞれの作業が自分のワークスペースの.kiroに従っている</li><li>途中で1つ強制終了しても、続きから再開できる</li><li>MCPサーバーが1つも起動していない</li></ul></li><li><h3>後に回すもの</h3><ul><li>マージの自動化（今はあなたがGitで行う）</li><li>契約の番号の自動照合</li><li>specの一覧の画面</li><li>通知、クレジット残量</li><li>ワークフロー</li></ul></li></ol>
<div class="g top2" style="margin-top:28px"><div><h3>許可の初期設定</h3><p>V3は、何も設定しないとファイルを書くたびに許可を求めます。その求めをこのアプリが受け、ワークスペースの中の、元に戻せるふつうのファイルの編集だけを自動で「今回だけ許可」にします。</p><p>コマンド、フォルダの外、.kiroと.gitの変更、説明のない操作は毎回あなたに聞きます。同じコマンドは、その作業の間だけ許可を続けられます。</p><h3>自動承認</h3><p>プロジェクトごとに、確認を省くスイッチがあります。初めはオフで、アプリを終了するとオフに戻ります。</p><p>省くのは、知っているコマンドを、ワークスペースの中だけで使う時です。外を使う、削除する、外部と通信する、Gitの履歴を変えるコマンドと、内容を判断できないコマンドは、オンでも聞きます。</p><p>プッシュの求めは、確認せずに拒否します。「常に許可」は選ばないので、Kiroの設定は変わりません。</p></div><div><h3>Git</h3><p>作業には自分のworktreeの中でのコミットまで依頼します。プッシュと本線へのマージは、作業にもこのアプリにもさせません。</p></div></div></section>

<section class="band" id="ui"><h2>中央の会話の中で、許可も承認も終えられる</h2>
<table class="stack"><thead><tr><th>画面</th><th>できること</th></tr></thead><tbody><tr><td>ホーム</td><td>全プロジェクトの、確認が必要なものを、待ち時間の長い順に並べる。プロジェクトを作る</td></tr><tr><td>プロジェクト</td><td>左のツリーに、プロジェクト、依頼、作業の3段。閉じていても、確認が必要な件数が出る。ツリーの＋から、プロジェクトとセッションをポップアップで追加できる。中央はメインセッションとの会話。許可、質問、結果の確認が、起きた順にカードで並ぶ。答えたカードは1行の記録になる。右は「詳細」。選んだ作業の様子、差分、Kiroとのやり取りが出て、その作業へ直接送信もできる</td></tr><tr><td>プロジェクト設定</td><td>ワークスペース、不要なデータの削除、許可の履歴、プロジェクトの表示名とフォルダ名</td></tr><tr><td>アプリ設定</td><td>送信キー（EnterかCtrl＋Enter）、同時に実行する数、保存先、hooks、Kiroの版とMCPが動いていないことの表示</td></tr></tbody></table>
<div class="g top2" style="margin-top:28px"><figure><img src="shot-ask.png" alt="左に作業のツリー、中央の会話にコマンドの許可を求めるカード、右に選んだ作業の結果と差分が並ぶ画面" width="1360" height="860"><figcaption>コマンドの許可。答えると、選んだ内容の1行になる</figcaption></figure><figure><img src="shot-result.png" alt="中央の会話に共通仕様の承認カード、右にその差分と許可の履歴が並ぶ画面" width="1360" height="860"><figcaption>共通仕様の承認。長い差分は右の「詳細」で読む</figcaption></figure></div>
<figure style="margin-top:28px"><img src="shot-plain.png" alt="中央の会話にGitのないフォルダの結果のカード、右に差分と、変更を元に戻す欄が並ぶ画面" width="1360" height="860"><figcaption>Gitなし。Kiroの編集機能を通っていない変更は分けて知らせ、選んだファイルだけ戻せる</figcaption></figure><p class="note" style="margin-top:14px">練習モードの本物の画面です。中身は模擬の相手が演じています。</p></section>

<section class="band z1" id="state"><h2>止まっている理由が、いつも1つに決まる</h2>
<div class="g top2">{{STATE}}<div>{{WT}}<h3 style="margin-top:28px">worktreeで気をつけること</h3><ul><li>Gitに入れていない.kiroのファイルはコピーされないので、このアプリがコピーします。</li><li>「常に許可」はフォルダごとに保存されるため、新しいworktreeでは聞き直される可能性があります {{INF}}。</li></ul></div></div></section>

<section class="band" id="win"><h2>Windowsでそのまま動かし、後始末までこのアプリが持つ</h2>
<div class="g top2">{{WIN}}<div><p>Windowsでそのまま動くKiro CLIを使います {{OK}}。サインインも<code>~/.kiro</code>もふだんのものを使い、WSLは要りません。</p><p>シェルの不具合が避けられない時だけ、WSLへ移す案を残します。</p><h3>気をつける不具合</h3><p>V3でシェルのコマンドが止まったまま戻らないという報告（12833）があります。止まった作業は、画面から止めて再開できます。</p></div></div>
<table class="stack" style="margin-top:28px"><thead><tr><th>項目</th><th>仕様</th><th>理由</th></tr></thead><tbody>
<tr><td>起動</td><td><code>kiro-cli.exe</code>を実体のパスで直接起動し、窓を出さない。作業フォルダはworktreeにする。agent設定の保存先は空のフォルダに向け、Kiroの自動変換があなたのファイルを書き換えないようにする。起動時に「hooksを使う」と伝える</td><td>cmdを挟むと、引用符の扱いと後始末が複雑になる</td></tr>
<tr><td>終了</td><td>応答を止め、入力を閉じて数秒待つ。残っていれば、そのKiroから生まれたプロセスごと<code>taskkill /T /F</code>で止める</td><td>Windowsでは、Node.jsからの終了が必ず強制になるため {{OK}}</td></tr>
<tr><td>置き去りの削除</td><td>番号、開始時刻、実行ファイルを台帳に残す。次の起動時に3つとも一致したものだけを止める</td><td>番号は使い回されるので、無関係なプログラムを止めないため</td></tr>
<tr><td>シェル</td><td>PowerShell 7を入れておくことを勧める。Kiroは7があれば7を使う</td><td>5.1は、ファイルに書く時の文字コードがUTF-8にそろわない</td></tr>
<tr><td>日本語</td><td>Kiroとの通信はUTF-8で、文字の途中で切れても壊れない読み方にする。ファイルの変更はシェルではなくKiroの編集機能で行うよう指示する。日本語を出すコマンドには、出力をUTF-8にする一文を付けさせる</td><td>日本語版Windowsでは、PowerShellの文字コードがUTF-8でないことがあり、出力が崩れうる。テストと差分はこのアプリが自分で読むので、画面の表示には影響しない</td></tr>
<tr><td>長いコマンド</td><td>裏に回ったコマンドが終わるまで、作業を「完了」にしない</td><td>V3は、60秒を超えたコマンドを初期設定で裏に回す {{OK}}</td></tr>
<tr><td>worktreeの保存先</td><td>ユーザーフォルダの<code>kw</code>の下に短い名前で置く。設定で変えられる</td><td>約260文字の制限に、フロントの<code>node_modules</code>が触れやすい</td></tr>
<tr><td>worktreeの準備</td><td>repoごとに準備コマンド（<code>npm ci</code>など）を登録し、作成後にこのアプリが実行する</td><td>Gitに入らない部品や<code>.env</code>は写らない</td></tr>
<tr><td>worktreeの削除</td><td>セッションを終えてから消す。使用中で消せなければ残して知らせる。未コミットの変更があれば消さない</td><td>Windowsは開いているファイルを消せない</td></tr>
<tr><td>日本語のファイル名、改行</td><td>Gitの一覧は区切り文字付きの形式（<code>-z</code>）で読む。改行の設定はrepoのものに従う</td><td>既定の表示では日本語名が記号に置き換わる</td></tr>
<tr><td>長い指示</td><td>契約や差分は本文に貼らず、ファイルのパスで渡す</td><td>約130KBの指示でKiroが黙って終了した報告がある（Linux、未解決）</td></tr>
<tr><td>配り方</td><td>フォルダを1つ置き、<code>start.cmd</code>で開く。Node.jsが必要。管理者権限は要らない作りにする</td><td>1つのexeにまとめると、署名がないと環境の制限で止められやすい</td></tr>
<tr><td>画面の守り</td><td>自分のPCからだけ開ける<code>127.0.0.1</code>で待ち受け、起動ごとに変わる鍵をURLに付ける</td><td>ほかのページやプログラムから操作されないため</td></tr></tbody></table></section>

<section class="band z1" id="fail"><h2>失敗したら止めて見せる。勝手にやり直さない</h2>
<table class="stack"><thead><tr><th>起きること</th><th>このアプリの動き</th><th>あなたがすること</th></tr></thead><tbody>
<tr><td>報告の枠がない、形が違う</td><td>1回だけ形を示してもう一度聞く。だめなら原文を見せる</td><td>完了、質問、やり直しから選ぶ</td></tr>
<tr><td>Kiroが途中で落ちた</td><td>「停止」にし、差分を保存する。同じ指示は自動で送り直さない（変更が二重になるおそれがあるため）</td><td>差分を見て再開を押す</td></tr>
<tr><td>このアプリやPCが落ちた</td><td>台帳を読み直し、作業中だったものを「停止」にする</td><td>1つずつ再開する</td></tr>
<tr><td>止まった作業を再開する</td><td>新しいセッションに、台帳の目的、残っている変更、最後の報告を渡す</td><td>続きから再開を押す</td></tr>
<tr><td>許可の求めを放置した</td><td>待ち続ける。時間切れで許可しない</td><td>許可か拒否を選ぶ</td></tr>
<tr><td>管理者のルールで拒否された</td><td>その旨を表示して止める。別の方法を試させない</td><td>管理者に相談する</td></tr>
<tr><td>MCPサーバーの起動を見つけた</td><td>そのセッションを止め、どの設定が原因かを示す</td><td>設定を直してから再開する</td></tr>
<tr><td>クレジットや回数の上限</td><td>「停止」にし、Kiroが返した理由を出す</td><td>時間を置いて再開する</td></tr></tbody></table>
<p style="margin-top:20px">再開では、いつも新しい会話を始め、台帳の目的、契約、コミット、残っている変更、最後の報告、やり取りを渡します。</p><p>Kiroの<code>session/load</code>は使いません。会話の記録が戻っても、Kiroが前の内容を覚えているとは限らないためです。</p></section>

<section class="band" id="msg"><h2>枠は2種類、記録は自分のPCの1か所</h2>
<div class="g top2"><div><h3>メインセッションからこのアプリへ</h3><pre>```manager
{
  "v": 1,
  "key": "k7f2",
  "actions": [
    { "type": "start",
      "place": "C:/work/api",
      "kind": "work",
      "title": "注文APIに配送日を足す",
      "goal": "deliveryDateを返す",
      "done": "テストが通ること" }
  ]
}
```</pre><p class="note" style="margin-top:8px">typeは start（開始）、send（追加の指示や回答）、ask_user（あなたへの質問）、finish（案件の終了）の4つです。</p>
<h3 style="margin-top:20px">作業からこのアプリへ</h3><pre>```report
{
  "v": 1,
  "key": "p3d8",
  "status": "question",
  "summary": "一覧画面まで実装済み",
  "question": "日付の書式は？",
  "options": ["2026-12-27", "12月27日"]
}
```</pre><p class="note" style="margin-top:8px">statusは done（完了）、question（質問）、blocked（進めない）の3つです。</p>
<h3 style="margin-top:20px">このアプリから各セッションへ</h3><p>普通の文章で送り、毎回の最後に合言葉と枠の書き方を付けます。会話が長くなって最初の説明が要約されても、形を保つためです。</p></div>
<div>{{DATA}}<h3 style="margin-top:24px">保存のしかた</h3><p><code>%LOCALAPPDATA%</code>の中に、SQLiteのファイルを1つと、Gitなしのワークスペースの元の中身を置きます。作業のワークスペースの中に、このアプリの記録は書きません。</p><p>Kiro自身の会話の記録には触れず、セッションの番号だけを控えます。サインイン情報は扱いません。</p></div></div></section>

<section class="band z1" id="verify"><h2>模擬の相手で、最初から最後まで試してある</h2>
<div class="g top2"><div><h3>試したこと</h3><p>Linuxで模擬の相手を使い、Gitありの2つのrepoと、Gitなしのフォルダを、本物のブラウザーの画面から最後まで通しています。</p><p>途中の終了、報告の失敗、止まるコマンド、拒否された操作、アプリ自体の強制終了、元に戻せない変更も含みます。</p></div><div><h3>使うPCで確かめること</h3><ul><li>Windowsでの起動、終了、作業フォルダの削除 {{UN}}</li><li>本物のKiroがメインセッションとして、分担の枠を正しく書くか {{UN}}</li><li>本物のKiroの編集の求めが、自動の許可に当てはまるか。外れた時は、あなたに聞きます {{UN}}</li></ul><p>Kiro CLIそのものの動きは、<code>checks</code>の確認プログラムで1項目ずつ試せます。</p></div></div></section>

<section class="band" id="wf"><h2>ワークフローは、選んだ作業の中だけで使う</h2>
<div class="g top2">{{WFS}}<div><h3>有効にするのはこのアプリ</h3><p>ACPで動かすセッションでは、「Kiroのワークフローを使う」を選んだ作業だけ、このアプリが合図を送って有効にします {{OK}}。返答は終わりの合図より先に終わるので、合図が来るまで報告を受け取りません。</p><h3>計画はこのアプリの画面で承認する</h3><p>Kiroからの計画の確認が、このアプリに届くとは限りません {{UN}}。そこで、先に計画を報告させ、会話のカードで承認します。承認の前に始まったものは、このアプリが止めます。</p><h3>初めはオフにしておく理由</h3><ul><li>許可の求めが段の数だけ増える。</li><li>クレジットの消費が増える。</li></ul></div></div>
<table class="stack" style="margin-top:28px"><thead><tr><th>役割</th><th>ワークフロー</th><th>このアプリのこのアプリ</th></tr></thead><tbody>
<tr><td>1つのrepoの中の分担</td><td>得意。並行、繰り返し、レビューができる</td><td>任せてよい。作業ごとに選び、計画を承認する</td></tr>
<tr><td>フロントとバックの分担</td><td>複数repoの書き方は公式ページになく、worktreeも分けない {{OK}}</td><td>このアプリが持つ。それぞれの.kiroを効かせるため</td></tr>
<tr><td>状況の画面と質問への回答</td><td>始まりと終わりの合図は受け取れる</td><td>このアプリが持つ。両repoを1画面にまとめるため</td></tr></tbody></table>
<h3 style="margin-top:28px">守っている決まり</h3><ul><li>始める前に、計画をこのアプリの画面で承認する。</li><li>使ってよいのは、1つのrepoの中だけにする。</li><li>「完了」は、終わりの合図が来るまで付けない。</li><li>裏の作業からの許可の求めも、同じ画面に出す。</li><li>止める時は、ワークフローを止めてからKiroを終える。</li><li>終わりの合図が届かない時は、様子をKiroに聞く。</li><li>承認した計画にない段が動いたら、結果の注意点に書く。</li></ul></section>

<section class="band top" id="ask" style="padding-top:clamp(32px,5vw,64px)"><h2>残っていること</h2><ol style="font-size:17px"><li><b>利用条件の確認。</b> 組織のPCで使う時は、先に組織の規則と、Kiroの利用条件を確かめてください。</li><li><b>3段階で試す。</b> 練習（Kiroなし）、サンプルのrepo（本物のKiro）、自分のrepoの順です。サンプルまでは、あなたのrepoに触れません。</li><li><b>使う範囲。</b> 今は、1人が自分のPCだけで使う作りです。</li></ol></section>

<section class="band" id="proof"><h2>どこまで確かか</h2>
<div class="g top2"><div><p>{{OK}} 公式のページかソース、または実際に動かした開発者の記録で読んだこと。</p><p>{{INF}} 読んだ内容からの判断。</p><p>{{UN}} 書かれておらず、動かして確かめる必要があること。</p><p>開発者の記録は、使うCLIと版が違うことがあります。</p><p>作業を並べるほどクレジットは早く減ります。Proは月20ドルで1,000クレジットです。</p></div>
<div><h3>読んだページ</h3><ul class="src">{{SRC}}</ul></div></div></section>
<script>
{for(const t of document.querySelectorAll('.stack')){const h=[...t.rows[0].cells].map(c=>c.textContent);for(const r of t.tBodies[0].rows)[...r.cells].forEach((c,i)=>c.dataset.l=h[i])}
const root=document.documentElement,key='kiro-theme';try{const s=localStorage.getItem(key);if(s)root.dataset.theme=s}catch{}
document.getElementById('th').onclick=()=>{const d=root.dataset.theme?root.dataset.theme==='dark':matchMedia('(prefers-color-scheme:dark)').matches;root.dataset.theme=d?'light':'dark';try{localStorage.setItem(key,root.dataset.theme)}catch{}};}
</script></body></html>
