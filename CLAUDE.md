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

## ツールの使い分け

- ランタイムとパッケージ管理は Bun を使う。`node`、`npm`、`npx`、`yarn`、`pnpm` は使わない
- Bun と gitleaks のバージョンは `mise.toml` で固定している。勝手に上げない
- `@types/bun` は `mise.toml` の Bun と同じバージョンに揃える
- lint は oxlint を使う。`bun lint` はこのバージョンの Bun では使えない
- `package.json` に `lint` と `format` という名前のスクリプトを作らない
- `.env` は Bun が自動で読み込む。`dotenv` は使わない

## 実装の方針

- サーバーは `Bun.serve()` を使う。`express` は使わない
- API のルーティングが必要なら `hono` を使う
- SQLite は `bun:sqlite` を使う。`better-sqlite3` は使わない
- プロセスの起動は `Bun.spawn` か `Bun.$` を使う。`execa` は使わない
- ファイルの読み書きは `Bun.file` と `Bun.write` を優先する
- 外部からの入力とエージェントの出力は `zod` で検証する
- 型は厳格に書く。`any`、型アサーション（`as`）、非 null アサーション（`!`）は使わない（`as const` は可）。oxlint が検出する
  - どうしても必要な場合だけ、`// oxlint-disable-next-line <rule> -- <理由>` で理由を書いて抑止する
- Promise は必ず `await` するか、意図的に待たない場合は `void` を付ける

## フロントエンド

- `Bun.serve()` の HTML imports を使う。`vite` は使わない
- 起点は `src/index.html` → `src/frontend.tsx` → `src/App.tsx`
- スタイルは Tailwind CSS を使う。テーマ変数は `styles/globals.css` にある
- UI 部品は shadcn/ui を使う。追加は `bunx --bun shadcn@latest add <name>`
- `src/components/ui/` の部品は、必要がなければ書き換えない

## 依存

- 依存の追加は必要最小限にする。Bun の標準機能で足りるなら追加しない
- 追加・更新した場合は、プルリクエストに理由を書く
- 依存は使い始めるときに追加する。先回りして入れない
- 追加後に `bunx knip` を実行する。`knip.json` の `ignoreDependencies` で警告を隠さない
  - 例外は、knip が読めない設定ファイルからだけ参照される依存（`bunfig.toml` の `bun-plugin-tailwind` など）

## テスト

- `bun:test` を使う。ファイル名は `*.test.ts` とし、対象のファイルの隣に置く
- 判断を含むロジックにテストを書く。ライブラリを呼ぶだけのコードや生成された UI 部品には書かない
- CI を通すために、既存のテストを削除、スキップ、弱体化しない

## コミット

- Conventional Commits に従い、英語で書く（例: `feat: add job queue`）
- 1つのコミットには1つの目的の変更だけを含める
- `git commit --no-verify` などでフックを回避しない
- 秘密情報（API キー、トークン、`.env` の中身）をコミットしない

## プルリクエスト

- `.github/pull_request_template.md` の形式に従い、日本語で書く
- 説明は、すべての変更が終わってから、最終的な差分をもとに書く
- 「確認したこと」には、実際に実行したコマンドとその結果だけを書く。実行していない確認は書かない
- 確認できなかったことは、「見てほしい点」に必ず書く
- 依頼されていない変更をした場合は、「依頼の範囲外で変えたこと」に書く

## 参考

Bun の API の詳細は `node_modules/bun-types/docs/**.mdx` にある。
