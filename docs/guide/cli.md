# CLI を使う

端末から、タスクを追加したり、進み具合を見たりできます。

## インストールする

`./setup` でセットアップを済ませていれば、`afkctl` はすでに入っています。

1. 入っているかを確認します

   ```bash
   afkctl version
   ```

2. 見つからないときは、AFK Factory のフォルダで、もう一度セットアップします
   - 済んでいる項目は、2度目に何も変えません

   ```bash
   ./setup
   ```

3. 準備ができているかを確認します
   - 足りないものがあれば、次にすることが出ます

   ```bash
   afkctl setup --check
   ```

`afkctl` は、動いているサーバーに接続します。
アクセスキーは自分で読むので、入力することはありません。

接続できないときは、サーバーを起動します。

```bash
afkctl service start
```

サービスとしてインストールしていないときは、AFK Factory のフォルダで `bun start` を実行します。

## タスクを追加する

```bash
afkctl add ログインのエラーを直す --kind bug --product ストア
```

- `--kind` には、機能、不具合、改善、初期設定、調査のどれかを書きます
  - `bug` のような英語の名前でも書けます
  - 省くと、機能になります
- `--product` は、プロダクトが1つだけなら省けます
- `--hold` を付けると、保留で追加します
- 長い説明は、ファイルから読めます

```bash
afkctl add 仕様を実装する --description-file spec.md
```

追加する前に、説明が足りているかも確認できます。
確認するたびに、Claude の利用の枠を使います。

```bash
afkctl check 仕様を実装する --description-file spec.md
```

## 進み具合を見る

```bash
afkctl status
```

ファクトリーの状態、対応が必要なもの、自動進行の設定を見られます。

タスクは、画面の一覧に出る番号で指します。

```bash
afkctl show 16
```

タスクに何か起きるまで待つこともできます。

```bash
afkctl wait 16
```

## よく使うコマンド

| コマンド                | すること                                |
| ----------------------- | --------------------------------------- |
| `afkctl list`           | 終わっていないタスクを並べる            |
| `afkctl list --done`    | 終わったタスクを、新しい順に並べる      |
| `afkctl open 16`        | タスクの画面を、ブラウザで開く          |
| `afkctl hold 16`        | 保留にする。戻すのは `release`          |
| `afkctl pause 16`       | 一時停止にする。続けるのは `resume`     |
| `afkctl cancel 16`      | 中止する。戻すのは `uncancel`           |
| `afkctl retry 16`       | 最初からやり直す                        |
| `afkctl continue 16`    | 入力待ちのタスクを続ける                |
| `afkctl auto on`        | 自動進行を始める。止めるのは `auto off` |
| `afkctl metrics`        | 期間の数字と、失敗の件数を見る          |
| `afkctl service status` | サーバーが動いているかを見る            |

- PR の確認待ちのタスクは、`close-and-cancel` で中止し、`close-and-retry` でやり直します
  - どちらも、PR を閉じます
- 承認を待つタスクは、`resume` では進みません
  - 画面で読んで、承認します

すべてのコマンドは、`afkctl help` に出ます。
コマンドごとの使い方は、後ろに `--help` を付けると出ます。

## 補完を設定する

zsh では、補完のファイルを置きます。

```bash
mkdir -p ~/.zfunc
afkctl completion zsh > ~/.zfunc/_afkctl
```

`~/.zshrc` の、`compinit` より前に、次の行を追加します。

```bash
fpath=(~/.zfunc $fpath)
```

bash では、`~/.bashrc` に次の行を追加します。

```bash
eval "$(afkctl completion bash)"
```

## 画面だけでできること

次の操作は、CLI にはありません。

- プロダクトとリポジトリの管理
- 要件と設計の承認と、やり直し
- ワークフローを変える変更の承認
- 作業ログを読むこと
- 操作の録画を見ること
- タスクに画像を付けることと、付けた画像を見ること、外すこと
- 自動進行を除く、設定の変更
