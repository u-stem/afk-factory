# afk-factory

日本語 | [English](./README.en.md)

席を離れている間に開発が進む、ローカル完結の自作ソフトウェアファクトリです。
Bun + TypeScript 製で、サーバーと管理画面を1つのプロセスで動かします。

## 必要なもの

- [mise](https://mise.jdx.dev/)（Bun、gh、gitleaks のバージョンを `mise.toml` で固定しています）
- GitHub のアカウント
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code)（エージェントで作業項目を進めるときだけ）

## セットアップ

```bash
mise install
gh auth login
bun install
bunx lefthook install
```

`gh`（[GitHub CLI](https://cli.github.com/)）は、`mise install` で入ります。
`gh auth login` で、GitHub にログインします。
プロダクトに GitHub のリポジトリを登録するときに、リポジトリを読めるかを `gh` で確かめます。
認証は `gh` に任せ、ファクトリーは秘密の情報を持ちません。

`lefthook install` で Git フックが入ります。
コミット時には、整形、lint、依存の向きの検査、秘密情報の検査が走ります。
push 時には、型検査が走ります。

## 起動

```bash
bun dev    # 開発サーバー（ホットリロードあり）
bun start  # 本番モード
```

サーバーは `127.0.0.1` だけで待ち受けます。

- `bun start` は `http://127.0.0.1:23500` で待ち受けます
- `bun dev` は、メインの checkout では `http://127.0.0.1:23501` で待ち受けます
- `bun dev` は、git の worktree では 23502 から 23509 の最初の空きポートで待ち受けます
- `PORT` 環境変数を指定すると、どの場合でもそのポートで待ち受けます

ポートが使用中のときの動きは、次のとおりです。

- `bun start` は、23500 が使用中なら止まります
- メインの checkout の `bun dev` は、23501 が使用中なら止まります
- worktree の `bun dev` は、23502 から 23509 のすべてが使用中のときだけ止まります
- `PORT` を指定したときは、そのポートが使用中なら止まります

## データの置き場所

作業項目などのデータは、SQLite の DB に保存します。

- `bun start` の DB は、`~/.local/share/afk-factory/afk-factory.db` に置きます
- `bun dev` は、リポジトリの `data/afk-factory.dev.db` を使います
- 開発用の DB は、普段使う DB とは別です
- 開発用の DB は、`bun run db:reset` で作り直せます
- `DATABASE_PATH` 環境変数で、場所を変えられます

詳しい決まりは [docs/database.md](./docs/database.md) を見てください。

エージェントの作業に使うフォルダは、DB とは別に置きます。

- `bun start` は、`~/.local/share/afk-factory/` の下の `repos/` と `runs/` を使います
- `bun dev` は、リポジトリの `data/` の下の `repos/` と `runs/` を使います
- `repos/` には、作業するリポジトリの複製を置きます
- `runs/` には、実行ごとに、worktree、エージェントの出力の記録、差分を置きます
- `AFK_FACTORY_DATA_DIR` 環境変数で、この2つを置くフォルダを変えられます
- Claude のログインは、どの場合も `~/.local/share/afk-factory/claude/` に置きます
- `XDG_DATA_HOME` 環境変数があれば、`~/.local/share` の代わりにそれを使います

## エージェントで作業項目を進める

ファクトリーは、待機中の作業項目を上から1件ずつ、エージェント（`claude -p`）に進めさせます。

- 1つの作業項目は、1つのリポジトリで、1つの PR になります
- 作業項目に使うリポジトリが決まっていないと、着手しません
- エージェントは、作業ブランチにコミットします
- ファクトリーは、検証のコマンドを流し、通らなければエージェントに直させます
- 検証が通ったら、ファクトリーが push して PR を作り、作業項目を確認待ちにします
- ファクトリーは、確認待ちの PR を5分ごとに調べます
- PR がマージされたら完了に、マージせずに閉じられたら中止にします

### ログイン

エージェントは、ファクトリー専用のフォルダの Claude のログインで動きます。
利用者のふだんの Claude の設定（skill、MCP、hooks、CLAUDE.md、メモリ）は使いません。
最初に一度だけ、次のコマンドでログインします。

```bash
CLAUDE_CONFIG_DIR=~/.local/share/afk-factory/claude claude auth login
```

- `XDG_DATA_HOME` を設定しているときは、`~/.local/share` をその値に置き換えます
- ログインには期限があります。切れたら、同じコマンドでログインし直します
- push と PR の作成には、利用者の `gh` のログインを使います
- `gh` にログインしていないと、着手しません
- `gh` のログインの確認は、ログインしている間、5分ごとに行います

### リポジトリの設定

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

- ファクトリーは、着手した時点の既定のブランチから、このファイルを読みます
- ファイルがないか、形が合わない作業項目には着手しません
- 既定のブランチが進んだら、もう一度読みます
- `prTemplate` がないときは、`.github/pull_request_template.md` などの標準の置き場を探します
- どこにもなければ、ファクトリーの既定のテンプレートを使います
- 検証が作るファイル（カバレッジ、ビルドの成果物など）は、`.gitignore` に入れておきます
  - 作業ツリーに残ると、コミットしていない変更とみなされます
- `setup` と `checks` のコマンドが背景に残したプロセスは、そのコマンドが終わると止まります
  - 検証に要るサーバーは、そのコマンドの中で起動して止めます

### ツールの版

- エージェント、`setup`、`checks` は、作業するリポジトリの mise の指定に従った版のツールを使います
- `[env]` のある `mise.toml` も読みます
- mise で入れたツールは、mise の shims を通して見つけます。shims のフォルダを `PATH` に入れておきます
- 作業するリポジトリの `mise.toml` にないツールは、mise のグローバルの設定の版を使います

### 自動で進める

自動で進める設定は、既定で切れています。
今は画面から変えられないので、API で入れます。

```bash
curl -X PATCH http://127.0.0.1:23500/api/factory/settings \
  -H 'Content-Type: application/json' \
  -d '{"autoRun": true}'
```

| キー                    | 中身                                                            |
| ----------------------- | --------------------------------------------------------------- |
| `autoRun`               | 自動で進めるか                                                  |
| `timeLimitMinutes`      | 1つの作業項目に使える時間の上限（分）                           |
| `budgetUsd`             | 1つの作業項目に使える金額の上限（米ドル）                       |
| `usageThresholdPercent` | Claude の5時間の利用枠の使用率（%）が、これに達したら着手しない |
| `reviewBacklogLimit`    | 確認待ちの作業項目が、この数に達したら着手しない                |

- 送ったキーだけが変わります
- 今の設定と状態は、`GET /api/factory` で読めます
- 使用率の上限は、席に戻ったときに、利用者が自分で使う分を残すためのものです
- 確認待ちの上限は、PR がたまって、人のレビューが追いつかなくなるのを防ぐためのものです
- 金額は、API の料金に換算した目安です。動くのは Claude のサブスクリプションの枠の中です
- 失敗か中止の作業項目は、`POST /api/work-items/<ID>/retry`（本文は `{}`）で待機中に戻せます

### 拡張

エージェントに渡す指示、skill、MCP、サブエージェント、設定を、まとめて「拡張」と呼びます。
拡張は、広い順に段を重ねて組み立てます。

| 段                 | 置き場                                     |
| ------------------ | ------------------------------------------ |
| ファクトリーの既定 | afk-factory に同梱しています               |
| リポジトリの拡張   | 作業するリポジトリにコミットされたファイル |

リポジトリの拡張として読むのは、次のファイルです。

- ルートの `CLAUDE.md`
- `.claude/skills/<名前>/SKILL.md` のある skill
- `.claude/agents/<名前>.md` のサブエージェント
- `.mcp.json` の `mcpServers`
- `.claude/settings.json` の `permissions.allow` と `permissions.deny`

重ね方は、次のとおりです。

| 種類                         | 重ね方                                           |
| ---------------------------- | ------------------------------------------------ |
| 指示（CLAUDE.md）            | 広い順に連結し、狭い段を優先するよう書き添えます |
| skill、MCP、サブエージェント | 名前が同じなら、狭い段のもので置き換えます       |
| 権限の規則                   | すべての段の和をとります。deny が勝ちます        |

- 指示の優先は、モデルへの依頼です。守られる保証はありません
- 入れ子の `CLAUDE.md`（`sub/CLAUDE.md` など）は読みません
- `.claude/settings.json` は、`permissions.allow` と `permissions.deny` だけを読みます。hooks、`env`、`model` などは読みません
- 拡張は、着手した時点の既定のブランチから読みます。作業ブランチでの変更は、その実行に効きません
- 読めなかった部品は捨て、実行の記録に理由を残します
- シンボリックリンクとサブモジュールの skill とサブエージェントは、読めない部品として扱います
- エージェントが拡張のファイルやテストの設定を変えた PR には、人の確認が要る印を付けます

### 安全について

- エージェント、`setup`、`checks` は、どれもホストでそのまま動きます
- worktree の外のファイルも読めます
- 外へ通信もできます
- 隔離の仕組みは、まだありません
- それまでは、試し用のリポジトリ以外では、自動で進めないでください
- エージェントには、利用者の `gh` のログインと、git の認証の設定を渡しません
- ただし、`~/.ssh` にパスフレーズのない鍵があると、エージェントが SSH で push できます

## 開発

確認コマンドと実装の方針は [CLAUDE.md](./CLAUDE.md) にまとめています。
変更を終える前に、そこに並んだ確認をすべて通してください。
