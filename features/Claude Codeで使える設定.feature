# language: ja
@アプリ
機能: Claude Codeで使える設定
  Claude Codeにも同じ働きのものがある項目は、Claude Codeを使う時にも出す。
  既定のモデルとエフォート、許可の設定（settings.json）の取り込み、エージェント、保存した指示とスキル。
  置く所と書き方は、Claude Codeのもの（.claude/agents、.claude/commands、.claude/skills）に合わせる。

  シナリオ: 選ぶ前の既定は、Claude Codeの設定に従い、何も指定しない
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    もし メインセッションに「1つ目」と送り、返事を待つ
    ならば Claude Codeの既定のモデルは、まだ選んでいないと分かる
    かつ ツールは、モデルもエフォートも指定されていない

  シナリオ: Claude Codeの既定を選ぶと、選んでいない所で、次の応答から使う
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    かつ Claude Codeのモデルの一覧を読み込む
    もし Claude Codeの既定のモデルを「practice-b」、エフォートを「high」にする
    かつ メインセッションに「1つ目」と送り、返事を待つ
    ならば メインセッションが使ったモデルは「練習用B」、エフォートは「high」と分かる

  シナリオ: Claude Codeの既定は、Kiroの既定とは別に持つ
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    かつ Claude Codeのモデルの一覧を読み込む
    もし Claude Codeの既定のモデルを「practice-b」、エフォートを「指定しない」にする
    ならば 既定のモデルは「auto」、エフォートは「medium」
    かつ Claude Codeの既定のモデルは「practice-b」、エフォートは「指定しない」

  シナリオ: Kiroだけにある「Auto」は、Claude Codeの既定にできない
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    ならば Claude Codeの既定のモデルを「auto」にしようとすると、「Autoは、Kiroだけで使えます」と断られる

  シナリオ: フォルダのsettings.jsonは、取り込むまで何も変えない
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    かつ プロジェクトのフォルダのsettings.jsonに、許可「Bash(node *)」と拒否「Bash(git reset:*)」がある
    ならば settings.jsonが1つ見つかり、「まだ取り込んでいない」と分かる
    かつ 開いているプロジェクトのルールは、まだない

  シナリオ: 取り込むと、Claude Codeの書き方を、このアプリのルールに直して使う
    前提 ワークスペースのClaude Codeが、コマンド「node custom-check.mjs」を実行しようとする
    かつ プロジェクトのフォルダのsettings.jsonに、許可「Bash(node *)」と拒否「Bash(git reset:*)」がある
    もし settings.jsonを、開いているプロジェクトに取り込む
    ならば 開いているプロジェクトのルールは「拒否 コマンド git reset *、git reset」「許可 コマンド node *、node」になっている
    かつ settings.jsonは、元のまま
    もし フォルダ「打ち合わせメモ」に、セッション「メモを1つにする」を直接追加する
    ならば 許可の履歴に、「node custom-check.mjs」が「許可「node *」」という理由の「許可」で残る

  シナリオ: ファイルの読み書きとWebのルールも、範囲を広げずに直す
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    かつ プロジェクトのフォルダのsettings.jsonに、許可「Edit(src/**)」「WebFetch(domain:example.com)」と拒否「Read(.env)」がある
    もし settings.jsonを、開いているプロジェクトに取り込む
    ならば 開いているプロジェクトのルールは「拒否 ファイルの読み書き **/.env」「許可 書き込み src/**」「許可 Webページの取得 https://example.com、https://example.com/*、http://example.com、http://example.com/*」になっている

  シナリオ: このアプリで使えない項目は、取り込む前に伝える
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    かつ プロジェクトのフォルダのsettings.jsonに、許可「mcp__github__*」「Agent(Explore)」「Bash(node *)」と拒否「Read(!keep.env)」がある
    ならば 取り込む前のsettings.jsonに、使えない項目として「mcp__github__*」「Agent(Explore)」「Read(!keep.env)」が出る
    もし settings.jsonを、開いているプロジェクトに取り込む
    ならば 開いているプロジェクトのルールは「許可 コマンド node *、node」になっている

  シナリオアウトライン: 読めない所があるsettings.jsonは、全体を取り込まない（<様子>）
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    かつ プロジェクトのフォルダに、読めないsettings.json（<様子>）がある
    ならば 取り込む前のsettings.jsonは、「<理由>」という理由で読めない
    かつ settings.jsonを取り込もうとしても断られ、ルールはまだない

    例:
      | 様子                       | 理由                           |
      | JSONとして読めない         | JSONとして読めません           |
      | permissionsがない          | permissionsがありません        |
      | 拒否が文の一覧でない       | denyは、文の一覧にしてください |
      | 拒否のルールの形が読めない | 読めないルール                 |

  シナリオ: .claude/agents のエージェントで、メインセッションが応答する
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    かつ プロジェクトのフォルダに、Claude Codeのエージェント「planner」がある
    もし メインセッションのエージェントを「planner」にする
    かつ メインセッションに「1つ目」と送り、返事を待つ
    ならば ツールが受け取ったエージェントは「planner」だけ

  シナリオ: 会話の途中でエージェントを変えると、記録を引き継いだ新しいセッションで続ける
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    かつ プロジェクトのフォルダに、Claude Codeのエージェント「planner」がある
    もし メインセッションに「1つ目」と送り、返事を待つ
    かつ メインセッションのエージェントを「planner」にする
    かつ メインセッションに「2つ目」と送り、返事を待つ
    ならば ツールが受け取ったエージェントは「planner」だけ
    かつ メインセッションが最後に受け取った文に「1つ目」とある
    かつ 会話に「エージェントを変えたため」と出る

  シナリオ: エージェントを変えなければ、同じ会話のまま続ける
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    かつ プロジェクトのフォルダに、Claude Codeのエージェント「planner」がある
    もし メインセッションのエージェントを「planner」にする
    かつ メインセッションに「1つ目」と送り、返事を待つ
    かつ メインセッションに「2つ目」と送り、返事を待つ
    ならば メインセッションの会話は、1回しか始まっていない

  シナリオ: 別のツールに変えている間に選んだエージェントは、元のツールに戻した後の会話に渡さない
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    かつ プロジェクトのフォルダに、エージェント「planner」がある
    かつ Claude Codeのモデルの一覧を読み込む
    もし メインセッションのモデルを「practice-b」、エフォートを「high」にする
    かつ メインセッションに「1つ目」と送り、返事を待つ
    かつ 使うツールを「Kiro」にする
    かつ メインセッションのエージェントを「planner」にする
    かつ 使うツールを「Claude Code」にする
    かつ メインセッションに「2つ目」と送り、返事を待つ
    ならば ツールが受け取ったエージェントはない
    かつ メインセッションが使ったモデルは「practice-b」ではない
    かつ メインセッションのモデルは、選んでいないと分かる

  シナリオ: Claude Codeでは、.claude/agents にないエージェントは選べない
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    かつ プロジェクトのフォルダに、Kiroのエージェント「planner」だけがある
    ならば メインセッションのエージェントに「planner」を選ぶと、「.claude/agents にありません」と断られる

  シナリオ: .claude/commands と .claude/skills を、保存した指示とスキルの一覧に出す
    前提 Claude Codeを使うことにして、サンプルのフォルダを開いている
    かつ プロジェクトのフォルダに、Claude Codeのコマンド「review」とスキル「deploy」がある
    ならば 一覧に、プロジェクトのフォルダの、保存した指示「review」とスキル「deploy」がある
