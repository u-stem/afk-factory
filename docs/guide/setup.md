# セットアップ

afk-factory を使い始めるまでの手順です。

## 必要なもの

- [mise](https://mise.jdx.dev/)（Bun、gh、gitleaks のバージョンを `mise.toml` で固定しています）
- GitHub のアカウント
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code)（エージェントで作業項目を進めるときだけ）

## インストール

```bash
mise install
gh auth login
bun install
bunx lefthook install
```

`gh`（[GitHub CLI](https://cli.github.com/)）は、`mise install` で入ります。
`gh auth login` で、GitHub にログインします。
プロダクトに登録できるのは、`gh` でログインしているアカウントが push できるリポジトリだけです。

- owner が、ログインしているアカウントか、そのアカウントがメンバーの組織であること
- 権限が `WRITE`、`MAINTAIN`、`ADMIN` のどれかであること
- アーカイブされていないこと

ほかの人の個人のリポジトリに、共同作業者として入っているものは登録できません。
ファクトリーは、着手と再開の前にも、同じ条件を `gh` で確かめます。
認証は `gh` に任せ、ファクトリーは秘密の情報を持ちません。

- ファクトリーは、鍵を作りません
- ファクトリーは、GitHub に何も登録しません

`gitleaks` も、`mise install` で入ります。
ファクトリーは、push する前に、`gitleaks` で秘密の値が入っていないかを確かめます。
サーバーの PATH から `gitleaks` が見つからないと、作業項目に着手しません。

`lefthook install` で Git フックが入ります。
コミット時には、整形、lint、依存の向きの検査、秘密情報の検査が走り、コミットメッセージの形も検査されます。
push 時には、型検査が走ります。

## ログイン

エージェントで作業項目を進めるときは、ファクトリー専用の Claude のログインを、最初に一度だけ行います。
ふだんの Claude のログインと分ける理由と、ファクトリーがこのログインをどう使うかは、[docs/factory/agent.md](../factory/agent.md) の「専用のログイン」にあります。

```bash
CLAUDE_CONFIG_DIR=${XDG_DATA_HOME:-~/.local/share}/afk-factory/claude claude auth login
```

- このコマンドは、`XDG_DATA_HOME` がないか、絶対パスであることを前提にしています
  - シェルは相対パスの `XDG_DATA_HOME` をそのまま展開しますが、ファクトリーは無視するためです（[running.md](./running.md) の「データの置き場所」）
- ログインには期限があります
- 切れたら、同じコマンドでログインし直します
- 設定の画面の「エージェント」のページ（`/settings/agent`）の「ログイン」の行に、claude のログインの状態が出ます
- ログインが要るときは、その行にログインのコマンドが出て、コピーのボタンで写せます
- ファクトリーが `gh` のログインをどう使うかは、[docs/factory/agent.md](../factory/agent.md) の「push と gh」にあります
