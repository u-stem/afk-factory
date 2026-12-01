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

- ランタイムとパッケージ管理には Bun を使う
- `node`、`npm`、`npx`、`yarn`、`pnpm` は使わない
- `.env` は Bun が自動で読み込む。`dotenv` は使わない
- Bun と gitleaks のバージョンは `mise.toml` で固定している。勝手に上げない
- `@types/bun` のバージョンは、`mise.toml` の Bun と揃える
- `bun lint` は使えない
- `package.json` に `lint` と `format` という名前のスクリプトを作らない

## 実装の方針

- 外部パッケージより Bun の組み込み機能を優先する

  | 用途           | 使うもの                   |
  | -------------- | -------------------------- |
  | サーバー       | `Bun.serve()`              |
  | SQLite         | `bun:sqlite`               |
  | プロセスの起動 | `Bun.spawn` または `Bun.$` |
  | ファイル       | `Bun.file` と `Bun.write`  |

- API のルーティングが必要になったら `hono` を使う
- 外部からの入力とエージェントの出力は `zod` で検証する
- `any`、型アサーション（`as`）、非 null アサーション（`!`）は oxlint が禁止している
- どうしても必要な場合だけ、理由を添えて抑止する。書き方は `// oxlint-disable-next-line <rule> -- <理由>`

## アーキテクチャ

- 構成の詳細は `docs/superpowers/specs/2026-12-01-clean-architecture-design.md` にある
- 依存の向きは oxlint が検査する。違反したら、エラーメッセージに従って直す
- `.oxlintrc.json` を変えたら、PR の「見てほしい点」に必ず書く
- 新しいファイルは、次の場所に置く

| 置くもの                                     | 場所                            |
| -------------------------------------------- | ------------------------------- |
| エンティティ、値オブジェクト                 | `src/server/domain/`            |
| ユースケース                                 | `src/server/application/`       |
| ユースケースが使うインターフェース（ports）  | `src/server/application/ports/` |
| DB、エージェント SDK、プロセス起動などの実装 | `src/server/infrastructure/`    |
| HTTP の入口                                  | `src/server/presentation/`      |
| 画面側のモデルと純粋なロジック               | `src/client/domain/`            |
| ports を使うフック                           | `src/client/application/`       |
| ports（API など）の実装                      | `src/client/infrastructure/`    |
| コンポーネント、ページ、UI だけのフック      | `src/client/presentation/`      |

## フロントエンド

- `Bun.serve()` の HTML imports を使う。`vite` は使わない
- スタイルは Tailwind CSS を使う
- UI 部品は shadcn/ui を使う。追加は `bunx --bun shadcn@latest add <name>`
- `src/client/presentation/components/ui/` の部品は、必要がなければ書き換えない

## 依存

- 依存は、使い始めるときに追加する。先回りして入れない
- Bun の標準機能で足りるなら追加しない
- 追加したら `bunx knip` を通す
- `knip.json` の `ignoreDependencies` で警告を隠さない
  - 例外は、knip が読めない設定ファイルからだけ参照される依存（`bunfig.toml` の `bun-plugin-tailwind` など）

## テスト

- `bun:test` を使う。ファイル名は `*.test.ts` とし、対象のファイルの隣に置く
- 判断を含むロジックにテストを書く。ライブラリを呼ぶだけのコードや生成された UI 部品には書かない
- CI を通すために、既存のテストを削除、スキップ、弱体化しない

## コミット

- Conventional Commits に従い、英語で書く（例: `feat: add job queue`）
- 1つのコミットには、1つの目的の変更だけを含める
- `--no-verify` などでフックを回避しない

## プルリクエスト

- `.github/pull_request_template.md` を読み、各欄のコメントに従って日本語で書く

## 文書

- 人が読めるように書く。1行に複数の事柄を詰め込まず、1つの箇条書きには1つの事柄だけを書く
- README と `docs/` 配下の文書は、日本語版と英語版（`*.en.md`）を両方置き、内容を揃える
- CLAUDE.md と PR テンプレートは日本語だけでよい
- 仕様書や実装計画などの作業用の文書は `docs/superpowers/` に置く
- 作業用の文書はコミットしない（`.gitignore` で除外している）。日英の対応も不要
- PR のマージ後に、その PR の作業用の文書を消す

## 参考

Bun の API の詳細は `node_modules/bun-types/docs/**.mdx` にある。
