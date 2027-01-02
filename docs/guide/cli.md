# CLI を使う

端末から、タスクを追加したり、進み具合を見たりできます。

## インストールする

`./setup` でセットアップを済ませていれば、`afktory` コマンドはすでに入っています。

1. 入っているかを確認します

   ```bash
   afktory version
   ```

2. 見つからないときは、afktory のフォルダで、もう一度セットアップします
   - 済んでいる項目は、2度目に何も変えません

   ```bash
   ./setup
   ```

3. 準備ができているかを確認します
   - 足りないものがあれば、次にすることが出ます

   ```bash
   afktory setup --check
   ```

CLI は、動いているサーバーに接続します。
アクセスキーは自分で読むので、入力することはありません。

接続できないときは、サーバーを起動します。

```bash
afktory service start
```

サービスとしてインストールしていないときは、afktory のフォルダで `bun start` を実行します。

## タスクを追加する

```bash
afktory add ログインのエラーを直す --kind bug --product ストア
```

- `--kind` には、機能、不具合、改善、初期設定、調査のどれかを書きます
  - `bug` のような英語の名前でも書けます
  - 省くと、機能になります
- `--product` は、プロダクトが1つだけなら省けます
- `--hold` を付けると、保留で追加します
- 長い説明は、ファイルから読めます

```bash
afktory add 仕様を実装する --description-file spec.md
```

追加する前に、説明が足りているかも確認できます。
確認するたびに、Claude の利用の枠を使います。

```bash
afktory check 仕様を実装する --description-file spec.md
```

## 進み具合を見る

```bash
afktory status
```

ファクトリーの状態、対応が必要なもの、自動進行の設定を見られます。

タスクは、画面の一覧に出る番号で指します。

```bash
afktory show 16
```

タスクに何か起きるまで待つこともできます。

```bash
afktory wait 16
```

## よく使うコマンド

| コマンド                 | すること                                |
| ------------------------ | --------------------------------------- |
| `afktory list`           | 終わっていないタスクを並べる            |
| `afktory list --done`    | 終わったタスクを、新しい順に並べる      |
| `afktory open 16`        | タスクの画面を、ブラウザで開く          |
| `afktory hold 16`        | 保留にする。戻すのは `release`          |
| `afktory pause 16`       | 一時停止にする。続けるのは `resume`     |
| `afktory cancel 16`      | 中止する。戻すのは `uncancel`           |
| `afktory retry 16`       | 最初からやり直す                        |
| `afktory continue 16`    | 入力待ちのタスクを続ける                |
| `afktory auto on`        | 自動進行を始める。止めるのは `auto off` |
| `afktory metrics`        | 期間の数字と、失敗の件数を見る          |
| `afktory service status` | サーバーが動いているかを見る            |

- PR の確認待ちのタスクは、`close-and-cancel` で中止し、`close-and-retry` でやり直します
  - どちらも、PR を閉じます
- 承認を待つタスクは、`resume` では進みません
  - 画面で読んで、承認します
  - 任せる設定の間は、[MCP](./mcp.md) で接続したエージェントにも依頼できます
- 確認待ちと入力待ちの、確認と回答も、任せる設定の間は、接続したエージェントに依頼できます

すべてのコマンドは、`afktory help` に出ます。
コマンドごとの使い方は、後ろに `--help` を付けると出ます。

## 補完を設定する

zsh では、補完のファイルを置きます。

```bash
mkdir -p ~/.zfunc
afktory completion zsh > ~/.zfunc/_afktory
```

`~/.zshrc` の、`compinit` より前に、次の行を追加します。

```bash
fpath=(~/.zfunc $fpath)
```

bash では、`~/.bashrc` に次の行を追加します。

```bash
eval "$(afktory completion bash)"
```

## 画面だけでできること

次の操作は、CLI にはありません。

- プロダクトとリポジトリの管理
- 要件と設計の承認と、やり直し
- 画面のモックアップの直し
  - この2つは、任せる設定の間は、[MCP](./mcp.md) で接続したエージェントにも依頼できます
- ワークフローを変える変更の承認
  - 設定で任せると、MCP で接続したエージェントにも依頼できます
- 作業ログを読むこと
- 操作の録画を見ること
- 実装した画面の画像を見ること
- タスクに画像を付けることと、付けた画像を見ること、外すこと
- 自動進行を除く、設定の変更
