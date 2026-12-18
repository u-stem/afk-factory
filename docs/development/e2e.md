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
  - `globalSetup`（`e2e/global-setup.ts`）が起こし、すべてのプロジェクトで共有する
- DB には、`bun preview` と同じ見本を書く
  - 見本は、`tools/showcase/` が子のプロセスで作る
  - 見本が持つものと、持たないものは、[preview.md](./preview.md) にある
- 自動実行は切のままで、パイプラインは流さない
  - 見本の項目に、着手は起きない
- 本物のファクトリーのポート（23500 から 23509）は、開かない
  - サーバーは、OS が選んだ空きポートで待ち受ける

## 画面の通し確認（`routes.e2e.ts`）

- 見本で開けるすべてのパスを、実際の Chromium で開く
  - パスは、見本に足した項目とプロダクトから導かれる（`tools/showcase/paths.ts`）
  - テストの側には、パスの一覧を書かない
  - パスごとに1つのテストを作る
  - 落ちたときは、テストの題が、置き場のパス（`/items/:review/runs`）を指す
    - ID に差し替えたパスは、テストの注釈（`path`）に残る
- 開いたパスごとに、次を確かめる
  - 見出し（h1）が見える
    - 画面を移る間の進み具合の線が消えてから確かめる
  - 見出しが、404 の画面でも、エラーの画面でもない
    - 見本が 404 を見せるために置いた `/nope` だけは、404 の画面が出ることを確かめる
  - `console.error`、`pageerror`、5xx がない
- パスは、2つのプロジェクトで開く
  - `chromium`: デスクトップの幅と、明るいテーマ
    - ほかのテストも流す
  - `narrow-dark`: 幅 390 と、暗いテーマ
    - `routes.e2e.ts` だけを流す
    - テーマは、OS の設定（`system`）に従う
    - ブラウザの暗い設定から、`html` に `dark` が付くことも確かめる
    - ページ自体が横にはみ出さないことも確かめる
      - 確かめるのは、`document.scrollingElement` の `scrollWidth` が `clientWidth` を超えないことである
      - 広い表などが、自分の枠の中で横に流れるのは、はみ出しに数えない
- 確かめられないもの
  - 見出しが出た後に、遅れて起きるエラーとはみ出し
  - 見た目の良し悪し（色、余白、字の大きさ）
    - 画像は撮らず、押す操作も流さない
  - 見本が持たない状態（[preview.md](./preview.md) の「見せられないもの」）

### 画面を足すとき

- 見本に、項目かプロダクトの行を足す（`tools/showcase/`）
  - 開くパスは、そこから増える
  - `routes.e2e.ts` にも、一覧にも、書き足さない
- 新しい種類のパス（固定の画面など）は、`tools/showcase/paths.ts` に足す
- 見本が 404 を見せる以外の理由で、エラーの画面が出る画面は、足せない
  - その画面は、通しのテストに置く

## 使うとき

- CI の job `e2e` が流す
  - `check` と `flow` の job と並べて動かす
  - 日本語の字を実際のフォントで並べるため、CJK のフォント（`fonts-noto-cjk`）を入れる
  - 手元の実行では、およそ2分かかる（2つのプロジェクトで、約440のテスト）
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
  - `baseURL`: `globalSetup` が起こしたサーバーを指す
  - `checkOverflow`: プロジェクトの設定で決める
    - true なら、ページ自体が横にはみ出さないことも確かめる
  - `browserErrors`: どのテストにも自動で付く
    - `console.error`、`pageerror`、5xx の応答があれば、テストを失敗にする
    - 中断した要求は、数えない
- ホストは `127.0.0.1` を使う
  - サーバーは、ほかの Host の要求を断る
- ワーカーは1つにする
  - サーバーを1つにして、DB を共有するため
- `bunx --bun playwright test --list` は使えない
  - パスの一覧は、`globalSetup` が起こしたサーバーから読むため
  - `--list` は `globalSetup` を通らないので、読む時点で止まる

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
