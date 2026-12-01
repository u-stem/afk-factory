# afk-factory

席を離れている間に開発が進む、ローカル完結の自作ソフトウェアファクトリ。

Bun + TypeScript 製。サーバーと管理画面を1つのプロセスで動かす。

## コマンド

| 目的               | コマンド                        |
| ------------------ | ------------------------------- |
| 開発サーバー       | `bun dev`                       |
| 整形               | `bun fmt`                       |
| 整形の確認         | `bun fmt --check`               |
| lint               | `bunx oxlint --deny-warnings`   |
| 型検査             | `bunx tsc --noEmit`             |
| 未使用コードの検出 | `bunx knip`                     |
| テスト             | `bun test --pass-with-no-tests` |

変更を終える前に、上の確認をすべて実行して通すこと。

## ツール

- Bun を使う。`node`、`npm`、`npx`、`yarn`、`pnpm`、`dotenv` は使わない（`.env` は Bun が読み込む）
- Bun と gitleaks は `mise.toml` で固定している。勝手に上げない。`@types/bun` も同じバージョンに揃える
- `bun lint` は使えない。`package.json` に `lint` と `format` という名前のスクリプトを作らない

## 実装の方針

- Bun の組み込みを使う: サーバーは `Bun.serve()`、SQLite は `bun:sqlite`、プロセス起動は `Bun.spawn` / `Bun.$`、ファイルは `Bun.file` / `Bun.write`
- API のルーティングが必要になったら `hono` を使う
- 外部からの入力とエージェントの出力は `zod` で検証する
- `any`・`as`・`!` は oxlint が禁止している。どうしても必要なら `// oxlint-disable-next-line <rule> -- <理由>` で抑止する

## フロントエンド

- `Bun.serve()` の HTML imports を使う。`vite` は使わない
- Tailwind CSS と shadcn/ui を使う。追加は `bunx --bun shadcn@latest add <name>`。`src/components/ui/` は必要がなければ書き換えない

## 依存

- 使い始めるときに、必要最小限だけ追加する。Bun の標準機能で足りるなら追加しない
- 追加後に `bunx knip` を通す。`ignoreDependencies` は、knip が読めない設定ファイルから参照される依存専用

## テスト

- `bun:test` を使う。ファイル名は `*.test.ts` とし、対象のファイルの隣に置く
- 判断を含むロジックにテストを書く。ライブラリを呼ぶだけのコードや生成された UI 部品には書かない
- CI を通すために、既存のテストを削除、スキップ、弱体化しない

## コミット

- Conventional Commits に従い、英語で書く（例: `feat: add job queue`）。1コミットに1つの目的
- `--no-verify` などでフックを回避しない

## プルリクエスト

- `.github/pull_request_template.md` を読み、各欄のコメントに従って日本語で書く

## 文書

- 人が読む文書（README と `docs/` 配下）は日本語版と英語版（`*.en.md`）を両方置き、内容を揃える。CLAUDE.md と PR テンプレートは日本語だけ

## 参考

Bun の API の詳細は `node_modules/bun-types/docs/**.mdx` にある。
