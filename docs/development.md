# 開発

[READMEへ戻る](../README.md)

このアプリを直す人のための説明です。

## 全体

```mermaid
flowchart LR
  UI["src/ui<br>React"] -->|HTTP| S["src/server<br>管理アプリ"]
  S --> L["src/server/agents<br>変換層"]
  L -->|ACP| K["Kiro CLI"]
  L -->|stream-json| C["Claude Code"]
  L -.練習とテスト.-> A["src/practice<br>模擬の相手"]
  UI --- H["src/shared<br>型と決まり"]
  S --- H
```

| コマンド | すること |
| --- | --- |
| `pnpm run check` | 形式、lint、型、ビルド、全部のテストを順に行う |
| `pnpm run format` | 形式をそろえる（oxfmt） |
| `pnpm run lint` | 誤りを探す（oxlint。型を使う規則も含む） |
| `pnpm test` | 単体と性質（PBT）のテスト、`features/` のアプリのシナリオ、シナリオとテストの対応（vitest、fast-check） |
| `pnpm run test:screens` | `features/` の画面のシナリオと、部品ごとのテスト。Storybookのplay functionを、実際のブラウザーでライトとダークの両方で動かす |
| `pnpm run storybook` | 画面の部品の一覧を開く |
| `pnpm run mutate` | コードをわざと変えて、テストが気づくか確認する（@mizchi/mutator） |
| `pnpm run test:checks` | `checks/` の確認プログラムを、模擬の相手で試す |

画面のテストには、初めに `pnpm exec playwright install chromium` が要ります。入っているChromiumを使う時は、環境変数 `KM_CHROME` にパスを書きます。

インストールの時にプログラムを動かしてよいパッケージは、[pnpm-workspace.yaml](../pnpm-workspace.yaml) の `allowBuilds` に書いた esbuild だけです。node-pty には、Windows用のできあがった部品が入っているので、プログラムを動かさずに使います。ほかにもあるパッケージを足すと、`pnpm install` が失敗します。Linux用の部品は付いていないので、`pnpm run build` の中の [tools/build-pty.ts](../tools/build-pty.ts) が、なければビルドします（C++のコンパイラー、make、python3 が要ります。できなくても、ビルドは続きます）。前に `npm ci` をしたフォルダでは、`node_modules` を消してから `pnpm install` をします。

## ふるまいを先に決める

アプリのふるまいは、[features/](../features/) に日本語のGherkinで書いてあります。機能を足す時や変える時は、次の順に進めます。

```mermaid
flowchart LR
  A["features/ に<br>シナリオを書く"] --> B["手順の動かし方を書き<br>失敗することを確かめる"] --> C[作る] --> D["pnpm run check"]
```

| シナリオの印 | 動かし方 | 手順を書く所 |
| --- | --- | --- |
| `@画面` | Storybookのplay functionで、実際のブラウザーを動かす | `test/behaviour/screens/` |
| `@アプリ` | 本物のアプリを起動し、模擬のツール（KiroかClaude Code）とつなぐ | `test/behaviour/app.steps.ts` |
| `@更新` | 練習用のリポジトリをGitHubの代わりにして、`update.cmd`（Linuxでは `update.sh`）を動かす | `test/behaviour/update.steps.ts` |

シナリオの文は、そのままテストの手順として動きます。テストのないシナリオ、相手のシナリオがないテスト、使っていない手順があると、`pnpm test` が失敗します。画面のシナリオを足した時は、`test/behaviour/screens/` の同じ名前のファイルに1行足します。

## ツールを足す

会話、許可、記録、画面は、どのツールかを知りません。ツールごとに違うことは、次の3つにまとめています。

```mermaid
flowchart LR
  T["ツールの言葉"] --> L["Link<br>つなぎと訳"] --> S["Session<br>共通の会話"] --> A["許可・記録・画面"]
  I["TOOLS<br>名前と、できること"] --> A
  M["Maker<br>始め方"] --> L
```

1. `src/shared/tools.ts` の `TOOLS` に、名前と、できること、エージェントや保存した指示を置く所（`kit`）、許可の設定のファイルの名前（`permits`）、エージェントを会話の途中で変えられるか（`agentOnce`）を足します。できないことは、画面に出ず、サーバーも受け付けません。使うツールはアプリ全体で1つ（`Settings.tool`）で、画面の文は `useTool()` で選んだツールの名前にします。
2. `src/server/agents/ツールの名前/` に、`Link` を継いだつなぎと `Maker` を置き、`tools.ts` の `MAKERS` に並べます。届いた知らせは、ACPの `session/update` の形に訳して、`Session` に渡します。
3. `src/server/app.ts` の `findTools` に、プログラムの探し方を足します。
4. `src/practice/` に模擬の相手を置き、`features/使うツール.feature` と同じシナリオを足します。

**操作が始まる前に、必ず `onAsk` で判断を待てることが条件です。** 待たせられないツールや版では、始めずに止めます。知らない種類の操作は、「種類の分からない操作」として渡せば、必ず確認になります。

## 検査とフォルダ

GitHubにpushするたびに、[.github/workflows/check.yml](../.github/workflows/check.yml) が、GitHubのWindowsとLinux（Ubuntu）のそれぞれで、次の検査を並べて動かします。結果は、リポジトリの「Actions」と、READMEの上の印に出ます。

```mermaid
flowchart LR
  P[push] --> A[形式、lint、型、ビルド、単体]
  P --> B[アプリのシナリオ<br>模擬のツール]
  P --> C[画面のシナリオ<br>本物のChromium]
  P --> D[更新のシナリオ]
```

lintは「誤り」と「怪しい書き方」の規則をすべてエラーにし、警告を残しません。外した規則は、理由を [.oxlintrc.json](../.oxlintrc.json) に書いています。

| フォルダ | 内容 |
| --- | --- |
| `features/` | アプリのふるまい。1つの機能に1つのファイル |
| `src/server/projects/` | プロジェクト、ワークスペース、アプリ設定 |
| `src/server/sessions/` | メインセッションと、作業のセッション |
| `src/server/approvals/` | 許可の求めと、自動で決める決まり |
| `src/server/changes/` | 作業用コピー、変更前のバックアップ、検査、承認、元に戻す |
| `src/server/agents/` | ツールとのつなぎの共通の部分（変換層）と、渡す文 |
| `src/server/agents/kiro/` | Kiro CLIだけの話し方 |
| `src/server/agents/claude/` | Claude Codeだけの話し方 |
| `src/server/terminal/` | 利用者のターミナル。1つごとに小さなプロセス（`host.ts`）が動き、その中でシェルをWindowsの擬似コンソールにつなぐ。今の画面はアプリが覚え、開いた画面へHTTPで流し続ける。記録には残さない |
| `src/ui/browser/` | 通知、インストール、鍵の受け渡し、アプリが止まっている時の画面 |
| `src/ui/chat/`、`detail/`、`tree/`、`home/`、`settings/` | 中央の会話、右の詳細、左のツリー、ホーム、設定。部品の隣に、Storybookの例とテスト（`*.stories.tsx`）を置く |
| `src/shared/` | 画面と管理アプリの両方で使う型と決まり |
| `src/shared/wire.ts`、`src/server/pack.ts` | 画面へ渡す状態の渡し方。状態を項目ごとの部分に分け、画面が持っている分と中身が違う部分だけを渡す。作業のうち、ツールが話している間だけ変わる分（`lives`）は、作業の記録と別の部分にしている |
| `src/update/` | `update.cmd` と `back.cmd` の中身 |
| `src/practice/` | 練習用の模擬の相手（模擬のKiroと、模擬のClaude Code）。本物のツールではありません |
| [`formal/`](../formal/README.md) | 仕様のモデル（Quint、Alloy）。順番と組み合わせを、決めた範囲ですべて調べる。`pnpm run check` には含まれない |
| `checks/` | Kiro CLIの動きを1項目ずつ確かめるプログラム。1つのファイルで動くよう、JavaScriptのままです |
| `test/` | `behaviour/` がシナリオの動かし方、`unit/` が単体と性質のテスト、`e2e/` が入口の守りなどの細かいテスト |
| `docs/glossary.md` | 画面で使う言葉と、使わない言葉。テストがこの表を読んで調べます |
| `docs/` | 使い方と開発の説明 |
| `docs/design/` | 図中心の設計書。`index.html` をブラウザーで開きます |
