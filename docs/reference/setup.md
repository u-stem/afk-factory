# セットアップ

AFK Factory を使い始めるまでの手順です。

## 必要なもの

- [mise](https://mise.jdx.dev/)（Bun、gh、Betterleaks のバージョンを `mise.toml` で固定しています）
- git 2.38 以上（衝突の解消に `git merge-tree --write-tree` を使うため）
- git の `user.name` と `user.email`（衝突の解消と、拡張リポジトリを新しく作るときに要ります）
  - ファクトリーを動かす利用者の、グローバルの設定（`git config --global`）に書きます
  - 衝突の解消が作るマージのコミットの、作者になります
  - 拡張リポジトリを新しく作るときの、最初のコミットの作者にもなります
  - 読むファイルは、ファクトリーを動かす利用者のホームの `~/.gitconfig` と `~/.config/git/config` です
    - 両方にあれば、`~/.gitconfig` の値を使います
    - 環境変数 `XDG_CONFIG_HOME` と `GIT_CONFIG_GLOBAL` は、ファクトリーが git に渡さないので、効きません
  - `includeIf` や `include` が指す別のファイルは、読みません
    - グローバルの設定のファイルに、直接書いた値を使います
  - 足りないときは、衝突の解消を頼んだ実行が、エージェントを動かす前に失敗します
    - ファクトリーが自分で頼んだ解消も、同じです
    - 解消を頼んでいない修正依頼では、衝突を解消せずに、依頼だけを直します
  - 足りないときは、拡張リポジトリを新しく作る操作が、何も作らずに断ります
  - GitHub で、メールアドレスを公開する push を断る設定にしているときは、次のようにします
    - `user.email` に、GitHub の noreply のアドレスを書きます
    - 書かないと、GitHub が `GH007` で push を断ることがあります
    - 拡張リポジトリを新しく作るときは、作った後の最初の push が断られます
- GitHub のアカウント
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code)（エージェントでタスクを進めるときだけ）

## インストール

clone した後は、リポジトリのフォルダで、`./setup` を実行します。

```bash
git clone <リポジトリの URL>
cd afk-factory
./setup
```

`./setup` は、`mise` だけがあれば動きます。
Bun も、`node_modules` も、先に要りません。
次の順に進み、1つの手順は、1行で伝えます。

- `mise install` で、`mise.toml` の道具（Bun、gh、Betterleaks）を入れます
- そのリポジトリの Bun で、`bun install --frozen-lockfile` を実行します
- このリポジトリの道具（Bun、gh、Betterleaks）のフォルダを、この実行の `PATH` に足します
  - 足すのは、`PATH` にまだないフォルダだけです
  - シェルの設定のファイルは、書き換えません
  - 足した `PATH` が、サービスの定義に写ります
- `afkctl setup` に引き継ぎます
  - `afkctl` を、`PATH` にあるフォルダに置きます
  - `gh` と `claude` のログインを確かめます
  - macOS では、サーバーをサービスとして入れます
  - macOS では、更新が止まったときの通知を、AFK Factory のアイコンで出す設定もします
    - ターミナルで実行したときだけ、始める前に聞きます
    - 設定しなくても、通知は、スクリプトエディタのアイコンで届きます
  - 詳しくは、[cli.md](./cli.md) の「初めての準備をする」にあります

`./setup` の引数は、`afkctl setup` に、そのまま渡します。
何度実行しても、整った項目は、2度目に何も変えません。
通知だけは、設定を済ませるまで、ターミナルでの実行のたびに聞きます。

- `mise` は、先に入れておきます
  - `./setup` は、`mise` 自身を入れません
  - ないときは、入れる場所を示して、終了コード 1 で止まります
- `mise` を有効にしていないシェルでも、`./setup` は動きます
  - `claude` と `git` は、先に `PATH` に要ります
  - 後で `afkctl setup` だけを実行して、`gh` が見つからないときは、`./setup` を案内します
- 何かが失敗したときは、どの手順が失敗したかと、次の手を示します
  - 直してから、もう一度 `./setup` を実行します
- `mise install` は、このリポジトリの `mise.toml` の道具だけを入れます
  - 自分の全体の設定（`~/.config/mise/config.toml`）の道具は、入れません
  - 親のフォルダの `mise.toml` の道具も、入れません
- `mise.toml` を信頼するかは、自分で決めます
  - `./setup` は、`mise trust` を実行しません
  - `mise install` が、信頼していないと断ったときは、次を実行してから、もう一度 `./setup` を実行します

```bash
mise trust <リポジトリ>/mise.toml
```

- `./setup` へのリンクを置いて呼んでも、リポジトリの場所を、リンクをたどって求めます
- 何も変えずに確かめるときは、`afkctl setup --check` を使います
  - `./setup --check` も、`mise install` と `bun install` は実行します

`afkctl setup` が「要対応」と示した項目は、自分で済ませます。
たとえば、次の `gh` のログインと、「ログイン」の節の `claude` のログインです。
済ませた後に、もう一度 `./setup` か `afkctl setup` を実行すると、確かめられます。

`gh`（[GitHub CLI](https://cli.github.com/)）は、`mise install` で入ります。
`gh auth login` で、GitHub にログインします。
プロダクトに登録できるのは、`gh` でログインしているアカウントが push できるリポジトリだけです。

- owner が、ログインしているアカウントか、そのアカウントがメンバーの組織であること
- 権限が `WRITE`、`MAINTAIN`、`ADMIN` のどれかであること
- アーカイブされていないこと

ほかの人の個人のリポジトリに、共同作業者として入っているものは登録できません。
ファクトリーは、着手と再開の前にも、同じ条件を `gh` で確かめます。

ファクトリーは、PR の変更と関わらない CI の失敗を、1回だけ流し直します。
流し直しには、GitHub Actions への書き込みの権限が要ります。

- `gh auth login` でブラウザからログインしたときは、そのまま使えます
- `GH_TOKEN` などで fine-grained のトークンを使うときは、Actions の「Read and write」を付けます
- 権限がなければ、流し直さずに、CI が落ちたことを通知します
  - タスクの画面と `afkctl show` は、権限を確かめるよう案内します

GitHub の認証は `gh` に任せ、ファクトリーは GitHub の認証情報を持ちません。

- ファクトリーは、SSH の鍵やトークンを作りません
- ファクトリーは、GitHub に何も登録しません

`betterleaks` も、`mise install` で入ります。
push の前の秘密の値の走査に使います（[safety.md](./safety.md)）。
`betterleaks` が見つからないか、版が違うと、タスクに着手しません。

## ログイン

エージェントでタスクを進めるときは、ファクトリー専用の Claude のログインを、最初に一度だけ行います。
ふだんの Claude のログインと分ける理由は、[docs/factory/agent.md](../factory/agent.md) の「専用のログイン」にあります。
ファクトリーがこのログインをどう使うかも、同じ節にあります。

```bash
CLAUDE_CONFIG_DIR=${XDG_DATA_HOME:-~/.local/share}/afk-factory/claude claude auth login
```

- このコマンドは、`XDG_DATA_HOME` がないか、絶対パスであることを前提にしています
  - シェルは相対パスの `XDG_DATA_HOME` をそのまま展開しますが、ファクトリーは無視するためです（[data.md](./data.md) の「置き場所」）
- ログインには期限があります
- 切れたら、同じコマンドでログインし直します
- 設定の画面の「エージェント」のページ（`/settings/agent`）の「ログイン」の行に、claude のログインの状態が出ます
- ログインが要るときは、その行にログインのコマンドが出て、コピーのボタンで写せます
- ファクトリーが `gh` のログインをどう使うかは、[docs/factory/agent.md](../factory/agent.md) の「push と gh」にあります

## 画面へのサインイン

サーバーを起こしたら、画面を開いて、一度だけサインインします。

- 画面は `http://127.0.0.1:23500` です
- 最初に開くと「サインインしてください」が出ます
- 「サインイン」を押すと、ブラウザに新しいタブが開き、そのままサインインします
  - 元のタブも、自動で切り替わります
  - 開くのは、この Mac の既定のブラウザです
- ターミナルで `afkctl open` を実行しても、サインインした画面が開きます
- 鍵を入力したり、貼ったりすることはありません
- サインインは、ブラウザに残ります
  - ポートが違う画面（`bun dev`）は、別にサインインします
- MCP の入口を使うときは、鍵を添えて登録します（[mcp.md](../guide/mcp.md) の「登録する」）
