# language: ja
機能: permissions.yamlの取り込み
  Kiroの標準の設定（permissions.yaml）を読み、このアプリのルールとして使う。
  元のファイルは書き換えない。読めない所があるファイルは、一部だけを取り込んで緩めることはしない。

  @アプリ
  シナリオ: 見つけたファイルは、取り込むまで何も変えない
    前提 Kiroの設定に、許可「node *」と拒否「git reset *」を書いたpermissions.yamlがある
    ならば permissions.yamlが1つ見つかり、「まだ取り込んでいない」と分かる
    かつ アプリ全体のルールは、まだない

  @アプリ
  シナリオ: 取り込むと、自分で足したルールと同じように効く
    前提 Kiroの設定に、許可「node *」と拒否「git reset *」を書いたpermissions.yamlがある
    かつ 作業のKiroは、コマンド「node test.mjs」を実行しようとする
    もし アプリ全体に、ルール「拒否 コマンド npm publish*」を足す
    かつ permissions.yamlを、アプリ全体に取り込む
    ならば アプリ全体のルールは「拒否 コマンド npm publish*」「許可 コマンド node *」「拒否 コマンド git reset *」になっている
    かつ permissions.yamlは、元のまま
    もし フォルダ「backend」に、セッション「配送日を返す」を直接追加する
    ならば 許可の履歴に、「node test.mjs」が、ルール「許可「node *」（アプリ全体）」による「許可」と残る

  @アプリ
  シナリオ: このアプリで使えない項目は、取り込む前に伝える
    前提 Kiroの設定に、MCPの許可と、コマンドの許可「node *」を書いたpermissions.yamlがある
    ならば 取り込む前の内容に、使えない項目として「mcp」が出る
    もし permissions.yamlを、アプリ全体に取り込む
    ならば アプリ全体のルールは「許可 コマンド node *」になっている

  @アプリ
  シナリオアウトライン: 読めない所があるファイルは、全体を取り込まない（<様子>）
    前提 Kiroの設定に、読めないpermissions.yaml（<様子>）がある
    ならば 取り込む前の内容は、「<理由>」という理由で読めない
    かつ permissions.yamlを取り込もうとしても断られ、ルールはまだない

    例:
      | 様子                             | 理由                       |
      | YAMLとして読めない               | YAMLとして読めません       |
      | 効果の名前を書き誤った           | 知らない効果「alow」       |
      | 項目の名前を書き誤った           | 知らない項目「efect」      |
      | ルールの一覧がない               | rulesがありません          |
      | 拒否する種類の名前を書き誤った   | 知らない種類「shel」       |

  @アプリ
  シナリオ: 元のファイルが変わっても、ルールは自動では変わらない
    前提 Kiroの設定に、許可「node *」と拒否「git reset *」を書いたpermissions.yamlがある
    もし permissions.yamlを、アプリ全体に取り込む
    かつ permissions.yamlを、許可「npm *」だけに書き換える
    ならば permissions.yamlが1つ見つかり、「取り込んだ後に変わった」と分かる
    かつ アプリ全体のルールは「許可 コマンド node *」「拒否 コマンド git reset *」になっている
    もし permissions.yamlを、アプリ全体に取り込む
    ならば アプリ全体のルールは「許可 コマンド npm *」になっている

  @アプリ
  シナリオ: 内容を見せた後に変わったファイルは、見せ直すまで取り込まない
    前提 Kiroの設定に、許可「node *」と拒否「git reset *」を書いたpermissions.yamlがある
    もし 内容を見た後に、permissions.yamlを、許可「*」だけに書き換えて取り込もうとする
    ならば 内容が変わったと伝わり、ルールはまだない

  @アプリ
  シナリオ: Kiroの設定がプッシュを許していれば、このアプリでは止められないと伝える
    前提 Kiroの設定に、許可「git *」だけを書いたpermissions.yamlがある
    ならば permissions.yamlの許可で、プッシュが確認なしに動くと分かる
    もし permissions.yamlに、拒否「git push*」を足す
    ならば permissions.yamlの許可では、プッシュは動かないと分かる

  @画面
  シナリオ: 中身と使えない項目を見てから取り込む
    前提 permissions.yamlが見つかる
    かつ アプリ設定の「許可のルール」を開いている
    もし 「内容を見る: C:\Users\me\.kiro\settings\permissions.yaml」を押す
    ならば 「permissions.yamlの取り込み」という窓が開く
    かつ 「node *」と表示される
    かつ 「mcp」と表示される
    かつ まだ取り込んでいない
    もし 「2件を取り込む」を押す
    ならば 取り込みが、アプリに伝わる

  @画面
  シナリオ: 読めないファイルには、取り込むボタンがない
    前提 読めないpermissions.yamlが見つかる
    かつ アプリ設定の「許可のルール」を開いている
    もし 「内容を見る: C:\Users\me\.kiro\settings\permissions.yaml」を押す
    ならば 「2番目のルールに、知らない項目「efect」があります」と表示される
    かつ 取り込むボタンはない

  @画面
  シナリオ: プッシュを止められない時は、Kiroの設定に足す文を見せる
    前提 プッシュを許しているpermissions.yamlが見つかる
    かつ アプリ設定の「許可のルール」を開いている
    ならば 「このアプリに確認が届かないので、プッシュを止められません」と表示される
    かつ 「git push*」と表示される
