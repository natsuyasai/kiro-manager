import html
E=html.escape
def T(x,y,s,c='',a='middle'): return f'<text x="{x}" y="{y}" text-anchor="{a}" class="{c}">{E(s)}</text>'
def B(x,y,w,h,lines,k=''):
    n=len(lines); o=f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" class="b {k}"/>'
    y0=y+h/2-(n-1)*9.5+4.8
    for i,l in enumerate(lines): o+=T(x+w/2,round(y0+i*19,1),l,('tb ' if i==0 else 'ts ')+k)
    return o
def A(x1,y1,x2,y2,k='',both=False): return f'<path d="M{x1} {y1}L{x2} {y2}" class="ar {k}" marker-end="url(#h)"'+(' marker-start="url(#h2)"' if both else '')+'/>'
def P(d,k=''): return f'<path d="{d}" class="ar {k}" marker-end="url(#h)"/>'
def S(h,body,label,w=360): return f'<svg viewBox="0 0 {w} {h}" role="img" aria-label="{E(label)}">{body}</svg>'
def F(svg,cap): return f'<figure>{svg}<figcaption>{cap}</figcaption></figure>'

hero=S(372,
 B(110,8,140,36,['あなた'],'u')+A(180,46,180,76,both=True)+T(190,66,'指示・承認','ts','start')+
 B(8,80,344,54,['管理役（自作するツール）','画面・起動・受け渡し・記録'],'x')+
 A(62,138,62,182,both=True)+A(180,138,180,182,both=True)+A(298,138,298,182,both=True)+
 T(121,165,'返答文','ts')+T(239,165,'返答文','ts')+
 B(8,186,108,60,['メイン','分担と確認'],'m')+B(126,186,108,60,['フロント','の作業'],'f')+B(244,186,108,60,['バック','の作業'],'k')+
 A(62,248,62,278)+A(180,248,180,278)+A(298,248,298,278)+
 B(8,282,108,54,['両方の要約','管理役が渡す'],'d')+B(126,282,108,54,['frontend','の.kiro'],'f d')+B(244,282,108,54,['backend','の.kiro'],'k d')+
 T(180,362,'MCPサーバーはどこにもない','tb'),
 '管理役がメイン、フロント、バックの3つのセッションと返答文でやり取りする。MCPサーバーは使わない')

ide=S(196,B(70,8,220,44,['IDEの1つの会話','両方の.kiroを混ぜて読む'],'u')+A(120,54,92,92)+A(240,54,268,92)+
 B(8,96,166,40,['frontend/.kiro'],'f d')+B(186,96,166,40,['backend/.kiro'],'k d')+
 T(180,164,'条件付きsteeringとhooksは同じrepo内だけで働く','ts')+T(180,186,'常に読むsteeringは、もう片方の作業中も効く','ts'),
 'IDEは1つの会話で両方の.kiroを読む')
two=S(196,B(8,8,166,54,['フロント作業','cwd = frontend'],'f')+B(186,8,166,54,['バック作業','cwd = backend'],'k')+A(91,64,91,92)+A(269,64,269,92)+
 B(8,96,166,40,['frontend/.kiro'],'f d')+B(186,96,166,40,['backend/.kiro'],'k d')+
 T(180,164,'読む.kiroは自分のrepoの分だけ','ts')+T(180,186,'両方にまたがる判断はメインが受け持つ','ts'),
 '作業セッションはそれぞれ自分のリポジトリの.kiroだけを読む')

arch=S(506,
 B(8,8,344,54,['画面','ボード・承認待ち・差分'],'u')+A(180,64,180,92,both=True)+T(190,83,'状態の更新・操作','ts','start')+
 '<rect x="8" y="96" width="344" height="194" rx="8" class="z"/>'+T(20,118,'管理役（常駐する1つのプログラム）','tb','start')+
 B(20,130,156,46,['セッション管理','起動・再開・中断'],'')+B(184,130,156,46,['返答の読み取り','検査・聞き直し'],'x')+
 B(20,184,156,46,['承認の受付','あなたの答えを返す'],'')+B(184,184,156,46,['作業台帳','依頼・報告・状態'],'')+
 B(20,238,156,40,['worktreeと差分'],'')+B(184,238,156,40,['テストの実行'],'')+
 A(62,292,62,350,both=True)+A(180,292,180,350,both=True)+A(298,292,298,350,both=True)+
 T(121,326,'ACP','tb')+T(239,326,'ACP','tb')+
 B(8,354,108,58,['メイン','kiro-cli acp'],'m')+B(126,354,108,58,['フロント','kiro-cli acp'],'f')+B(244,354,108,58,['バック','kiro-cli acp'],'k')+
 A(62,414,62,444)+A(180,414,180,444)+A(298,414,298,444)+
 B(8,448,108,50,['まとめ用の','フォルダ'],'d')+B(126,448,108,50,['frontend','のworktree'],'f d')+B(244,448,108,50,['backend','のworktree'],'k d'),
 '画面の下に管理役があり、ACPで3つのkiro-cliを動かす。連携用のMCPサーバーはない')

hand=S(530,
 B(90,8,180,46,['セッションの返答','文章の最後に報告の枠'],'k')+A(180,56,180,84)+
 B(90,88,180,46,['応答が終わったか','ACPの応答完了で判断'],'')+A(180,136,180,164)+
 B(90,168,180,46,['枠を取り出して検査','合言葉・形・値'],'x')+
 A(160,216,160,254)+T(152,240,'合格','ts','end')+
 P('M272 191H314V254')+T(310,240,'不合格','ts','end')+
 B(262,258,92,50,['1回だけ','聞き直す'],'')+P('M342 256V31H274','dash')+
 A(308,310,308,350)+T(300,336,'2回目も不合格','ts','end')+
 B(250,354,104,50,['原文を見せる','あなたが判断'],'u')+
 B(80,258,160,46,['作業台帳に記録','状態を更新'],'')+
 P('M110 306V416','nh')+P('M110 416H180V428')+P('M110 416H62V428')+
 B(8,432,96,52,['完了','テストへ'],'')+B(112,432,112,52,['質問','メインへ渡す'],'')+B(232,432,120,52,['進めない','あなたへ知らせる'],'')+P('M180 416H292V428')+
 T(180,514,'枠がなければ「報告なし」とし、推測で完了にしない','ts'),
 '返答の最後に付く報告の枠を管理役が取り出し、検査に合格したら台帳へ記録する流れ')

win=S(372,
 B(70,8,220,44,['ブラウザー（画面）','127.0.0.1と、毎回変わる鍵'],'u')+A(180,54,180,82,both=True)+
 '<rect x="2" y="76" width="356" height="286" rx="8" class="z" style="fill:none"/>'+
 B(12,86,336,44,['管理役（Node.js）','窓を出さずに直接起動する'],'x')+
 A(92,132,92,164,both=True)+A(268,132,268,164,both=True)+
 B(12,168,160,46,['kiro-cli.exe','フロント用'],'f')+B(188,168,160,46,['kiro-cli.exe','バック用'],'k')+
 A(92,216,92,240)+A(268,216,268,240)+
 B(12,244,160,44,['PowerShellなど','Kiroが生むもの'],'f d')+B(188,244,160,44,['PowerShellなど','Kiroが生むもの'],'k d')+
 T(180,316,'終了時は、Kiroと、そこから生まれたものを','ts')+T(180,334,'まとめて止めて、残りがないか確かめる','ts'),
 'Windowsの中で管理役が2つのkiro-cli.exeを直接起動し、終了時は子のプロセスもまとめて止める')

wfs=S(430,
 B(70,8,220,40,['管理役からの指示'],'x')+A(180,50,180,72)+
 B(70,76,220,44,['repoのセッション','ワークフローを始める'],'f')+
 P('M130 122L130 150L86 150L86 174')+P('M230 122L230 150L274 150L274 212')+
 B(8,178,156,48,['先に返答が終わる','まだ「完了」ではない'],'d')+
 '<rect x="190" y="190" width="162" height="126" rx="8" class="z"/>'+T(271,208,'裏で動く作業','ts')+
 B(200,218,142,40,['作業A','別のセッション'],'f')+B(200,266,142,40,['作業B','別のセッション'],'f')+
 A(271,318,271,340)+B(190,344,162,40,['終わりの合図'],'m')+
 P('M188 364L120 364L120 346')+B(8,300,156,44,['ここで報告を読む','2回目の返答'],'x')+
 T(180,412,'作業Aも作業Bも、個別に許可を求める','ts'),
 'ワークフローでは最初の返答が先に終わり、裏の作業が終わった合図の後の返答を報告として読む')

data=S(306,
 B(8,8,146,58,['案件','目的・契約の番号'],'m')+A(156,37,202,37)+T(179,28,'1対多','ts')+
 B(206,8,146,58,['作業','repo・状態・担当'],'x')+
 A(310,68,310,104)+P('M240 68V86H81V104')+
 B(206,108,146,58,['やり取り','送った文と返答の原文'],'')+
 B(8,108,146,58,['承認','内容・答え・時刻'],'')+
 P('M240 68V86H180V232H202')+B(206,204,146,58,['確認結果','テスト・差分の番号'],'')+
 B(8,204,146,58,['repoの登録','場所・テスト・本線'],'d')+
 T(180,292,'原文を残すので、あとから判断の理由をたどれる','ts'),
 '案件に複数の作業がぶら下がり、作業ごとにやり取り、承認、確認結果を残す')

def seq():
    X={'u':38,'m':132,'f':228,'k':322}; o=''
    for k,l,c in (('u','あなた','u'),('m','メイン','m'),('f','フロント','f'),('k','バック','k')):
        o+=f'<path d="M{X[k]} 44V704" class="ll"/>'+B(X[k]-36,8,72,34,[l],c)
    y=76
    def m(a,b,t,k=''):
        nonlocal y
        x1,x2=X[a],X[b]; d=4 if x2>x1 else -4
        mid=(x1+x2)/2
        r=f'<text x="{mid}" y="{y-9}" text-anchor="middle" class="ts halo">{E(t)}</text>'+A(x1+d,y,x2-d,y,k); y+=40; return r
    def band(t,k=''):
        nonlocal y
        r=f'<rect x="4" y="{y-20}" width="352" height="28" rx="4" class="{k or "bd"}"/>'+T(180,y-1,t,'tb '+('onx' if k else '')); y+=42; return r
    o+=m('u','m','「注文に配送日を足す」')
    o+=band('1. 契約を先に決める')
    o+=m('m','k','API定義の変更案を頼む')+m('k','m','定義ファイルとコミット番号')
    o+=m('m','u','契約の差分を見せる')+m('u','m','承認','yes')
    o+=band('2. 固定した契約で並行に作る')
    o+=m('m','k','この契約で実装')+m('m','f','同じ契約の写しを渡す')
    o+=m('f','m','質問: 日付の書式は？')+m('m','f','契約どおり、と回答')
    o+=m('k','m','完了と証拠')+m('f','m','完了と証拠')
    o+=band('3. 管理役がコマンドで確かめる')
    o+=T(180,y-8,'両repoのテスト＋契約の番号が一致するか','ts halo'); y+=22
    o+=m('m','u','差分と結果を報告')+m('u','m','バック→フロントの順に統合')
    return S(y-10,o,'API契約の変更を、契約の確定、並行実装、確認の3段階で進める順序')

state=S(452,
 B(120,8,120,38,['準備中'],'')+A(180,48,180,80)+T(190,70,'起動できた','ts','start')+
 B(120,84,120,42,['作業中'],'m')+
 P('M120 98H66V160')+T(60,92,'許可が要る','ts')+B(8,164,116,46,['承認待ち','あなた'],'x')+P('M90 162V114H116')+
 P('M240 98H294V160')+T(300,92,'迷った','ts')+B(236,164,116,46,['質問中','メイン→あなた'],'x')+P('M270 162V114H244')+
 A(180,128,180,250)+T(180,194,'完了報告','ts halo')+
 B(120,254,120,42,['確認中'],'')+T(180,314,'','')+
 P('M120 268H100V236H150V130','')+T(56,262,'不合格なら','ts')+T(56,280,'やり直し','ts')+
 A(180,298,180,336)+T(190,322,'テストと契約が合格','ts','start')+
 B(120,340,120,46,['統合待ち','あなた'],'x')+A(180,388,180,410)+B(120,412,120,34,['完了'],'')+
 T(302,372,'どの状態からでも','ts')+B(252,382,100,40,['停止・失敗'],'d')+T(302,442,'再開すると作業中へ','ts'),
 '作業セッションの状態は準備中、作業中、承認待ち、質問中、確認中、統合待ち、完了と移る')

wt=S(290,
 B(8,8,166,40,['frontend（本体）'],'f d')+B(186,8,166,40,['backend（本体）'],'k d')+
 A(50,50,50,92)+A(132,50,132,92)+A(269,50,269,92)+
 B(8,96,80,50,['worktree','作業A'],'f')+B(94,96,80,50,['worktree','作業B'],'f')+B(186,96,166,50,['worktree','作業C'],'k')+
 A(50,148,50,184)+A(132,148,132,184)+A(269,148,269,184)+
 B(8,188,344,40,['差分を見て、あなたが統合を押す'],'x')+
 T(180,254,'同じrepoの作業も別フォルダなので上書きしない','ts')+T(180,274,'重なりは統合の時に競合として見える','ts'),
 '各リポジトリから作業ごとのworktreeを作り、統合はあなたが行う')

def tbl(head,rows,cls='stack'):
    return f'<table class="{cls}"><thead><tr>'+''.join(f'<th>{h}</th>' for h in head)+'</tr></thead><tbody>'+''.join('<tr>'+''.join(f'<td>{c}</td>' for c in r)+'</tr>' for r in rows)+'</tbody></table>'
ok='<b class="c ok">文書で確認</b>'; inf='<b class="c inf">推定</b>'; un='<b class="c un">未確認</b>'

kiro=tbl(['.kiroの中身','CLI（V3）が起動フォルダから読むか','ACP経由でも読むか','注意'],[
 ['steering','読む。4つの読み込み方に対応',ok+' CrewのドキュメントにCLIが起動フォルダから読むと記載','途中の変更が反映されない報告がある（8月、旧版）'],
 ['agents','読む。同名ならrepo側が優先',inf+' 「信頼しない設定だと読まない」とあり、既定は信頼済み','独自agentがsteeringを引き継ぐかは公式ページ間で説明が食い違う'],
 ['hooks','読む。IDEと同じJSON形式',inf+' 同上','手動実行のhookはCLIで動かせない'],
 ['MCP設定','この道具では使わない',ok+' 管理者の設定でMCPを切ると、外から渡した分も含めてすべて止まる','登録があれば起動せず、起動を見つけたら管理役が止める'],
 ['skills','読む。全体の同名skillより優先',un+' ACPのページに記載なし','独自agentでは指定が要る場合がある'],
 ['specs','使える。タスクの並列実行にも対応',un+' コマンド操作がACPで通るか不明','性質ベースの正しさ検査はIDEのみ'],
])
cover=[('MCPなしで使える',['不可','見込み','見込み','使える']),('画面',['あり','端末内','あり','作る']),('メインが作業を起動',['あり','あり','なし','作る']),('状況の一覧',['あり','あり','あり','作る']),('承認をまとめて返す',['あり','一部','あり','作る']),('repoごとの.kiro',['設定次第','手動','見込み','作る']),('Windows',['あり','あり','あり','作る']),('最終更新',['12/24','12/22','7/14','—'])]
cl={'使える':'y','不可':'no','なし':'q','見込み':'p','あり':'y','端末内':'p','一部':'p','設定次第':'p','手動':'p','不明':'q','作る':'w'}
cov='<table class="cov"><thead><tr><th></th><th>Kiro Crew</th><th>kmux</th><th>Bugyo</th><th>自作</th></tr></thead><tbody>'+''.join(f'<tr><th>{a}</th>'+''.join(f'<td class="{cl.get(v,"")}">{v}</td>' for v in b)+'</tr>' for a,b in cover)+'</tbody></table>'

routes=[('A','返答の最後に、決まった形の枠を付ける','採用','Kiroの返答文だけで済み、許可の求めが出ない。質問も自然に返せる。','形を守らないことがある。応答が終わるまで届かない。','best'),
('B','管理役が外から見て判断する','土台に使う','作業中、承認待ち、終了はKiroの通知で分かる。差分とテストも管理役が自分で調べる。','なぜ止まったかまでは分からない。','best'),
('C','フォルダにファイルで置く','予備','長い内容に強く、あとで読み返せる。','書き込みの許可が要る。書き忘れ、書きかけ、Gitへの混入が起きる。','best2'),
('D','専用コマンドをシェルで打たせる','見送り','途中でもすぐ届き、形も崩れにくい。','コマンドの許可が要り、管理者の規則で止まりうる。',''),
('E','hooksで終了を知らせる','使わない','終了時に必ず動く。','終了はACPで分かるので重複する。各repoの.kiroに書き足すことになる。','')]
rt=''.join(f'<li class="{k}"><span class="l">{a}</span><div><h3>{b}</h3><p>{d}<br>{e}</p></div><b class="tag">{c}</b></li>' for a,b,c,d,e,k in routes)

src=[('ワークフロー','https://kiro.dev/docs/workflows/','12/26取得'),('ワークフローの書き方','https://kiro.dev/docs/workflows/authoring/','ファイルの形'),('設定の一覧','https://kiro.dev/docs/reference/settings/','12/27取得'),('hooks','https://kiro.dev/docs/hooks/','12/26取得'),('ACPでhooksを動かす合図','https://github.com/stablyai/orca/pull/46030','開発者の実測、Windows 11'),('ACPでのワークフロー','https://github.com/openabdev/openab/issues/1607','開発者の実測、CLI 3.3.0'),('再開で会話が空になる件','https://github.com/kirodotdev/KiroCrew/pull/25521','Crewの修正記録'),('ACP（CLI）','https://kiro.dev/docs/cli/acp/','12/17更新'),('V3のACP移行ガイド','https://kiro.dev/docs/cli/v3/acp-migration/','12/16更新'),('CLIの変更履歴','https://kiro.dev/changelog/cli/','12/27取得'),('MCPの管理者設定','https://kiro.dev/docs/enterprise/governance/mcp.md','12/15更新'),('権限の管理者設定','https://kiro.dev/docs/enterprise/governance/permissions.md','11/30更新'),('管理者設定の一覧','https://kiro.dev/docs/enterprise/governance/','12/26取得'),('権限の既定','https://kiro.dev/docs/permissions/','12/26取得'),('APIキーの管理','https://kiro.dev/docs/enterprise/governance/api-keys/','11/30更新'),('ACPの仕様','https://agentclientprotocol.com/protocol/v1/session-setup.md','12/27取得'),('kmux','https://kiro.dev/docs/cli/kmux/','12/25更新'),('サブエージェント','https://kiro.dev/docs/custom-agents/subagents/','12/25更新'),('IDEのマルチルート','https://kiro.dev/docs/ide/editor/multi-root-workspaces/','8/4更新'),('hooksの種類','https://kiro.dev/docs/hooks/types/','12/26取得'),('skills','https://kiro.dev/docs/skills/','12/22更新'),('Crewのソース','https://github.com/kirodotdev/KiroCrew','12/26時点'),('CLIのマルチルート要望','https://github.com/kirodotdev/Kiro/issues/11961','未対応、11/19時点'),('FAQ（利用範囲）','https://kiro.dev/faq/','12/26取得'),('CLI 2.0とWindows対応','https://kiro.dev/changelog/cli/2-0/','日付なし'),('Kiroの組み込みツール','https://kiro.dev/docs/tools/','12/27取得'),('ローカルの隔離機能','https://kiro.dev/docs/sandbox.md','12/27取得'),('Node.jsの子プロセス','https://nodejs.org/download/release/v24.13.0/docs/api/child_process.html','v24.13'),('Gitの長いパス','https://gitforwindows.org/git-cannot-create-a-file-or-directory-with-a-long-path.html','日付なし'),('大きな指示の不具合','https://github.com/kirodotdev/Kiro/issues/12200','未解決、Linuxでの報告'),('Bugyo（ACPの実測記録あり）','https://github.com/Sannrox/bugyo','0.3.1、7/13')]
srch=''.join(f'<li><a href="{u}">{E(n)}</a> <span>{d}</span></li>' for n,u,d in src)

page=open('page.tpl').read()
for k,v in dict(HERO=hero,IDE=F(ide,'IDEのマルチルート: 1つの会話に2つの.kiroを集める'),TWO=F(two,'この道具: repoごとに会話を分ける'),ARCH=F(arch,'黄色が、MCPの代わりをする部分'),HAND=F(hand,'報告1回分の受け渡し'),DATA=F(data,'保存するもの'),WIN=F(win,'Windowsでの動かし方と後片付け'),WFS=F(wfs,'ワークフローの進み方'),SEQ=F(seq(),'例: 注文APIに配送日を足す'),STATE=F(state,'色の付いた3つが、あなたか、メインの答えを待つ状態'),WT=F(wt,'同時に書いても上書きしない仕組み'),KIRO=kiro,COV=cov,ROUTES=rt,SRC=srch,OK=ok,INF=inf,UN=un).items(): page=page.replace('{{'+k+'}}',v)
import re; assert '{{' not in page, re.findall(r'\{\{\w+',page)
open('index.html','w').write(page)
