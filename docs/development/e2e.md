# 画面の確かめ（`bun run e2e`）

この文書が、`bun run e2e` の使い方と、Bun で動かすときの限界の SSOT である。

- 動きの細部と値の SSOT は、`e2e/` と `playwright.config.ts` のコードとコメントである

## 何をするか

- `bun run e2e` は、Playwright で Chromium を開き、画面を確かめる
  - 実行は `bunx --bun playwright test` である
  - 手元の `node_modules` に固定した版を使う
- サーバーは、`bun ui-check` と同じ隔離で、1つだけ起こす
  - 使い捨ての DB、データの置き場、ログインのフォルダを使う
  - パスの先頭に、偽の `claude`、`gh`、`git` の包みを置く
  - npm のレジストリは偽物に向け、外への通信は見張る
  - 起こす道具は、`tools/ui-check/` から読む
- 自動実行は切のままで、見本の流れは流さない
  - 画面の状態は、見本の DB で作る（今は、まだない）
- 本物のファクトリーのポート（23500 から 23509）は、開かない
  - サーバーは、OS が選んだ空きポートで待ち受ける

## 使うとき

- CI の job `e2e` が流す
  - `check` と `flow` の job と並べて動かす
  - リリースの前提には入れない
  - ブランチの保護の必須にも、まだしない
- 手元では、必須にしない
  - 流すのは、CI の `e2e` が落ちたものを再現するときだけである
  - 流すときは、`bun run test:parallel` と同じ順番待ちを通る
    - 仕組みは、[testing.md](./testing.md) の「重い実行の順番待ち」にある
- 初めて流すときは、ブラウザを入れる
  - `bunx --bun playwright install chromium`
- 落ちたときは、`playwright-report/` と `test-results/` が残る
  - CI では、落ちたときだけ、成果物として上げる
  - 2つとも、`.gitignore` で除いている

## 書き方

- テストは、`e2e/` に `*.e2e.ts` の名前で置く
  - `*.spec.ts` と `*.test.ts` にしない
  - `bun test` が拾い、カバレッジと名前の検査に入るため
- `test` と `expect` は、`e2e/fixtures.ts` から読む
  - `@playwright/test` から直に読まない
- `e2e/fixtures.ts` の道具は、次のとおりである
  - `server`: 隔離したサーバーを、ワーカーごとに1つ起こす
  - `baseURL`: そのサーバーを指す
  - `browserErrors`: どのテストにも自動で付く
    - `console.error`、`pageerror`、5xx の応答があれば、テストを失敗にする
    - 中断した要求は、数えない
- ホストは `127.0.0.1` を使う
  - サーバーは、ほかの Host の要求を断る
- ワーカーは1つにする
  - サーバーを1つにして、DB を共有するため

## Bun で動かすときの限界

Playwright 1.65 以降は、Bun でテストの実行器を動かせる。
次の限界は、Playwright のリリースノートに書かれている。

- 監視のモード（`--ui` と `--watch`）は使えない
- `--tsconfig` と、`tsconfig.json` の JSX の設定は、読まれない
- ESM のローダーを、自分で差し込めない

動かすときは、Node ではなく、Bun を使う。

- `bunx --bun playwright ...` と書く
  - 実行ファイルの先頭行が `node` を指すので、`--bun` を付けないと Node で動く
- パスの別名（`@/` と `@tools/`）は、Bun の解決に任せる

## 見直す条件

- Playwright を上げるときは、`bun run e2e` が通ることを確かめる
- Bun を上げて落ちたときは、まず上の限界に当たらないかを見る
