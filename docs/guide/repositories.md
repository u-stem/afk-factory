# 作業するリポジトリの準備

ファクトリーが作業するリポジトリに、前もって用意しておくものです。

## リポジトリの登録

- プロダクトのページの上の帯の「設定」から、プロダクトの設定の画面を開きます
- 設定の画面の「リポジトリ」の欄を押すと、登録できるリポジトリの一覧が開きます
- 打った文字で、`owner/name` を絞り込めます
- 一覧から選ぶと、その場で登録します
- 一覧は、最後に読んでから少しの間は、GitHub に問い合わせずに出します
- 作ったばかりのリポジトリや、変えたばかりの権限を出すときは、一覧の下の「読み直す」を押します
- 登録できるリポジトリの条件は、[setup.md](./setup.md) の「インストール」にあります

登録したリポジトリの設定は、あなたの Mac の上で動くか、エージェントに渡ります。

- `.afk-factory/config.json` の `setup` と `checks` のコマンドは、あなたの Mac の上で、あなたのユーザーとして動きます
- `.mcp.json` の MCP サーバーは、エージェントに渡ります
- コマンドで起動する MCP サーバーは、あなたの Mac の上で、あなたのユーザーとして動きます
- `.claude/settings.json` の権限の規則も、エージェントに渡ります
- エージェントに渡るものの全体は、[docs/factory/agent.md](../factory/agent.md) の「拡張」にあります

信頼できるリポジトリだけを登録してください。

## リポジトリの設定

作業するリポジトリに、`.afk-factory/config.json` をコミットしておきます。

```json
{
  "setup": ["bun install --frozen-lockfile"],
  "checks": [
    { "name": "lint", "run": "bunx oxlint --deny-warnings" },
    { "name": "test", "run": "bun test" }
  ],
  "prTemplate": ".github/pull_request_template.md",
  "protectedPaths": ["infra/**"]
}
```

| キー             | 中身                                                        | 必須 |
| ---------------- | ----------------------------------------------------------- | ---- |
| `setup`          | 着手の前に、worktree の中で順に流すコマンドの列             | 任意 |
| `checks`         | 検証のコマンド。名前とコマンドの組を、流す順に1つ以上並べる | 必須 |
| `prTemplate`     | PR の本文に使うテンプレートの、リポジトリ直下からのパス     | 任意 |
| `protectedPaths` | 変えたら、PR に人の確認が要る印を付けるパス（glob）の列     | 任意 |

- 検証が作るファイル（カバレッジ、ビルドの成果物など）は、`.gitignore` に入れておきます
  - 作業ツリーに残ると、コミットしていない変更とみなされます
- 検証に要るサーバーは、そのコマンドの中で起動して止めます
  - 理由は、[docs/factory/agent.md](../factory/agent.md) の「子のプロセスの止め方」にあります
- `.afk-factory/config.json` がないリポジトリを登録すると、自動進行が入っている間に、ファクトリーが設定の案を作ります
  - 案は、プロダクトの設定の画面のリポジトリの行に出ます
  - 案を作るエージェントは、リポジトリを読むだけで、コマンドは流しません
  - 案は「作り直す」で作り直せます
  - 案は「やめる」でやめられます
  - 承認して PR にする操作は、まだありません。案を見て、`config.json` を手で書いてください
- `config.json` の形が正しくないリポジトリには、案を作りません。あなたが書いたものを上書きしないためです

ファクトリーがこのファイルを使う場面は、次の文書にあります。

- いつ読み、読めないときに着手をどう控えるか: [docs/factory/limits.md](../factory/limits.md) の「設定のファイルの確かめ方」
- `setup` と `checks` の流し方: [docs/factory/pipeline.md](../factory/pipeline.md) の「準備」と「検証」
- PR のテンプレートの探し方: [docs/factory/pipeline.md](../factory/pipeline.md) の「PR」
- `protectedPaths` の印: [docs/factory/pipeline.md](../factory/pipeline.md) の「人の確認が要る変更」
- 設定の案の作り方: [docs/factory/preparation.md](../factory/preparation.md)

## ツールの版

ファクトリーがツールの版をどう選ぶかは、[docs/factory/agent.md](../factory/agent.md) の「ツールの版」にあります。

- mise の shims のフォルダを `PATH` に入れておきます
  - mise で入れたツールは、mise の shims を通して見つけるためです
- 作業するリポジトリの `mise.toml` にないツールは、mise のグローバルの設定の版を使います
- `checks` がその版を使えるよう、作業するリポジトリが求める版を、前もって `mise install` で入れておきます

## 拡張

作業するリポジトリにコミットした指示、skill、MCP、サブエージェント、権限の規則は、「拡張」としてエージェントに渡します。
読むファイル、重ね方、読めない部品の扱いは、[docs/factory/agent.md](../factory/agent.md) の「拡張」にあります。
