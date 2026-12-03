# afk-factory

日本語 | [English](./README.en.md)

席を離れている間に開発が進む、ローカル完結の自作ソフトウェアファクトリです。
Bun + TypeScript 製で、サーバーと管理画面を1つのプロセスで動かします。

## 必要なもの

- [mise](https://mise.jdx.dev/)（Bun、gh、gitleaks のバージョンを `mise.toml` で固定しています）
- GitHub のアカウント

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

## 開発

確認コマンドと実装の方針は [CLAUDE.md](./CLAUDE.md) にまとめています。
変更を終える前に、そこに並んだ確認をすべて通してください。
