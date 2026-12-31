# 固定した依存

この文書が、版を固定した依存の理由と見直す時期と確認方法の SSOT である。

- インストールのときにスクリプトを動かせる依存も、この文書に書く
- 固定した版は、勝手に上げない
- 上げるときは、その依存の「確認方法」をすべて通す
- 版がコードと合っていることは、`tools/doc-check/version-pins.medium.test.ts` が確かめる

## メジャー版を上げるとき

固定していない依存と、間接の依存にも当てはまる。

- 上げる前に、変更履歴を読む
  - なくなった機能、変わった動き、要るランタイムの版を探す
  - npm の配布物に、変更履歴が入っていないことがある
    - そのときは、GitHub のリポジトリにある変更履歴か、リリースの説明を読む
- その依存を使う側が、変わった所を使っていないかを確かめる
  - 間接の依存なら、引き込む側の、`node_modules` の中のコードを見る
- 変わった所と、使う側への影響を、PR の「影響の範囲」に書く
  - 影響がないときも、何が変わり、なぜ影響がないかを書く
    - 書かないと、マージする人が、同じことを初めから調べ直すため
- 変更履歴を読めなかったら、PR の「確認したこと」に、未確認と理由を書く

## @tanstack/react-router

- `@tanstack/react-router` は 1.170.18 に固定している
  - 単独で上げない
  - 理由: 1.170.19 以降は router-core 1.171.16 以降を引き込む
  - その開発用のコードは、循環 import の途中でモジュールを読む
  - Bun の開発サーバーが `Cannot read properties of null (reading 'replaceRouteChunk')` で落ちる
  - 見直す時期: Bun の開発サーバーが循環 import を扱えるようになったとき
  - 見直す時期: TanStack がその最上位の参照をなくしたとき
  - 確認方法: `bun dev` を起動して `/settings` を開き、「エージェント」と「MCP」のタブも開く

## drizzle-orm と drizzle-kit

- `drizzle-orm` と `drizzle-kit` は 0.x の版に固定している
  - 上げるときは、2つを揃えて上げる
  - 理由: 0.x と 1.x では、マイグレーションのフォルダの構成が違う
  - 確認方法: `bun run db:generate` で新しいファイルができない
  - 確認方法: `bun test` が通る

## esbuild

- esbuild は、`package.json` の `overrides` で 0.25.12 に固定している
  - 理由: drizzle-kit 0.31 が、脆弱性（GHSA-67mh-4wv8-2f99）のある esbuild 0.18 を引き込むため
  - 脆弱性は `bun audit` で除外せず、古い版を入れないことで防ぐ
  - 見直す時期: drizzle-kit が esbuild 0.18 を引き込まなくなったとき（1.0.0-rc.6 は esbuild に依存していない）
  - 0.25.12 は drizzle-kit 自身の範囲（^0.25.4）に入る
  - 0.25.12 は tsx（~0.28.0）と @esbuild-kit/core-utils（~0.18.20）の範囲からは外れる
  - 確認方法: `overrides` を外して `bun install` し、`bun audit` が通ること

## domutils

- domutils は、`package.json` の `overrides` で 4.1.2 に固定している
  - 理由: budoux が使う linkedom が、脆弱性のある domutils 3.2.2 と 4.0.2 を引き込むため
    - 脆弱性は6つあり、重いものは GHSA-42h4-gpjh-8xhf と GHSA-67qx-9g9r-35qr である
    - 4.0.2 以前が対象で、4.1.0 で直っている
  - 脆弱性は `bun audit` で除外せず、古い版を入れないことで防ぐ
  - 見直す時期: linkedom が、domutils 4.1.0 以降を使う htmlparser2 を指定したとき
  - 4.1.2 は css-select 7 自身の指定（^4.0.2）の範囲に入る
  - 4.1.2 は htmlparser2 10.1.0 自身の指定（^3.2.2）の範囲から外れる
    - htmlparser2 は、`getFeed` の呼び出しと、全体の再公開にだけ使う
  - 確認方法: `overrides` を外して `bun install` し、`bun audit` が通ること
  - 確認方法: `COVERAGE=off bun test src/client/lib/phrases.small.test.ts` が通ること
    - budoux を読み込むと、linkedom を通して domutils も読み込まれる
  - 確認方法: budoux の `translateHTMLString` が、例外を投げずに HTML を返すこと
    - 画面は、linkedom を通らない入口だけを使う

## postcss-selector-parser

- postcss-selector-parser は、`package.json` の `overrides` で 6.1.6 に固定している
  - 理由: @tailwindcss/typography 0.5.20 が、脆弱な 6.0.10 を厳密に指定しているため
    - 脆弱性は、GHSA-rj75-hqrm-r3gf である（6.1.5 未満が対象）
  - 脆弱性は `bun audit` で除外せず、古い版を入れないことで防ぐ
  - 見直す時期: @tailwindcss/typography が、脆弱性のない postcss-selector-parser（6.1.5 以降）を指定したとき
  - 6.1.6 は @tailwindcss/typography 自身の指定（6.0.10 のみ）の範囲から外れる
  - 確認方法: `overrides` を外して `bun install` し、`bun audit` が通ること
  - 確認方法: `bun preview` を Chrome で開き、タスクの詳細の説明に `prose` が効くこと

## glob

- glob は、`package.json` の `overrides` で 15.0.14 に固定している
  - 理由: textlint 16.1.4 が、脆弱性のある glob 13.0.7 を指定しているため
    - glob の脆弱性は、GHSA-qxr8-q827-836c と GHSA-c6wh-w8c3-cv3g である（14.0.5 以前が対象）
    - 15.0.4 以前の glob には、GHSA-ph72-6qx5-m2gq もある
    - 15.0.13 以前の glob には、GHSA-w4g8-mp59-hhc3 もある
    - 引き込む minimatch 10.2.6 にも、GHSA-g3hv-75wg-m249 と GHSA-c859-jr93-m5j4 がある
  - glob 15.0.14 は minimatch 11 を引き込むので、minimatch の脆弱性も同時に直る
  - 脆弱性は `bun audit` で除外せず、古い版を入れないことで防ぐ
  - 見直す時期: textlint が、脆弱性のない glob（15.0.14 以降）を指定したとき
    - textlint 16.2.6 の指定（^14.0.9）では、まだ足りない
  - 15.0.14 は textlint 自身の指定（^13.0.7）の範囲から外れる
  - 確認方法: `overrides` を外して `bun install` し、`bun audit` が通ること
  - 確認方法: `bun test tools/doc-check/textlint.medium.test.ts` が通ること
    - textlint の CLI を1回起動するテストがある
      - CLI は、ファイルの探索で glob を使う
    - 文書を調べるテストは、`lintText` を使うので glob を通らない

## minimatch

- minimatch は、`package.json` の `overrides` で 11.0.25 に固定している
  - 理由: @stryker-mutator/core 10.2.0 が、脆弱性のある minimatch 10.2.6 を引き込むため
    - 脆弱性は、GHSA-g3hv-75wg-m249 と GHSA-c859-jr93-m5j4 である（11.0.7 以前が対象）
    - 11.0.24 以前の 11 系には、GHSA-p9q2-3w37-w9wr がある
  - 脆弱性は `bun audit` で除外せず、古い版を入れないことで防ぐ
  - 見直す時期: @stryker-mutator/core が、脆弱性のない minimatch（11.0.25 以降）を指定したとき
  - 11.0.25 は @stryker-mutator/core 自身の指定（~10.2.4）の範囲から外れる
    - Stryker は、変異をかけるファイルと、写さないファイルを選ぶのに使う
  - 11.0.25 は glob 15 自身の指定（^11.0.26）の範囲からも外れる
    - 11.0.26 で変わったのは、次の2つの照合だけで、ここではどちらも使わない
      - Windows のパスの照合
      - 大文字と小文字を区別しない照合
  - 確認方法: `overrides` を外して `bun install` し、`bun audit` が通ること
  - 確認方法: `COVERAGE=off bun test tools/mutation/main.medium.test.ts` が通ること
    - 本物の Stryker を流す

## qs

- qs は、`package.json` の `overrides` で 6.17.2 に固定している
  - 理由: @stryker-mutator/core が使う typed-rest-client が、脆弱な 6.15.1 を厳密に指定しているため
    - 脆弱性は4つあり、最後まで残るものは GHSA-6pq8-jhm2-2vcw である（6.16.0 以前が対象）
  - 脆弱性は `bun audit` で除外せず、古い版を入れないことで防ぐ
  - 見直す時期: typed-rest-client が、脆弱性のない qs（6.16.1 以降）を指定したとき
  - 6.17.2 は typed-rest-client 自身の指定（6.15.1 のみ）の範囲から外れる
    - Stryker は、外のサーバーへ報告を送る機能と、初めの設定を作る機能でだけ使う
    - このリポジトリは、どちらも使わない
  - 確認方法: `overrides` を外して `bun install` し、`bun audit` が通ること
  - 確認方法: `COVERAGE=off bun test tools/mutation/main.medium.test.ts` が通ること

## Stryker

- `@stryker-mutator/core` は 10.2.0 に固定している
- `@hughescr/stryker-bun-runner` は 1.8.3 に固定している
  - 上げるときは、2つを合わせて確かめる
  - 理由: 2つの組み合わせが、Bun で動くことを確かめた版だからである
    - Stryker は、Node で動かす前提の道具だが、ここでは `bun --bun` で動かす
  - 理由: `tools/mutation/` が、次の作りに頼っているため
    - core の bin の場所
    - ランナーの設定の名前（`bun.testFiles`、`bun.env` など）
    - 写しのパスに `.stryker-tmp/sandbox-` があると、ランナーが写しの中だと見分けること
    - 変異の種類の名前と、置き換えの文の書き方
      - `tools/mutation/exclude.ts` が、文に括弧を足す種類を、名前で選ぶ
  - ランナーは、個人が作っている
    - 版を上げるときは、公開された中身を読んで確かめる
    - 見るのは、起こすプロセス、書くファイル、外への通信、足した依存である
  - ランナーは、`typescript` 7 に対応していない（指定は `<7`）
    - `bun install` が警告しても、上げたり下げたりしない
    - 設定の `tsconfigFile` に、ないファイルを渡して避けている
  - 見直す時期: Bun の版を上げるとき
  - 見直す時期: ランナーが TypeScript 7 に対応したとき
  - 見直す時期: ランナーが、テストを別のセッションで起こさなくなったとき
    - `tools/mutation/processes.ts` の、子孫を控えて止める処理を簡単にできる
  - 確認方法: `COVERAGE=off bun test tools/mutation` が通ること
  - 確認方法: PR #602 の変更で流すと、`BARE_RANGE` の `v?\d+` を `v?\d` にする変異が残ること
    - 流し方は、[testing.md](./testing.md) の「ミューテーションテスト」にある

## @git-diff-view

- `@git-diff-view/react` と `@git-diff-view/file` は 0.1.8 に固定している
  - 上げるときは、2つを揃えて上げる
  - 理由: 差分の部品（`src/client/components/file-diff.tsx`）が、ライブラリの中の作りに頼っているため
  - 広げる操作のボタンを、`button.diff-widget-tooltip` と `data-title` で見つける
    - 見つけたボタンから英語の `title` を外し、日本語の名前を付けている
  - 作りが変わると、広げる操作が日本語の名前を失い、待たずに出る英語のツールチップが戻る
  - `src/client/styles/diff-view.css` が、ライブラリの次の3つに頼っている
    - 色の変数（`--diff-*--`）の名前
    - 横に貼り付く行番号の作り
    - 変わらない行の行番号を、半透明の `div` で包む作り（`.diff-line-num > div`）
      - 読める濃さにするために、半透明を打ち消している
      - 打ち消すのは、1列表示だけである
        - 2列表示は、半透明を `style` で直に指定するため
  - `lowlight` と `highlight.js` は、`@git-diff-view/lowlight` が使う版と揃える
    - 理由: `tools/build/lowlight-yaml.ts` が直に読むため
  - 見直す時期: ライブラリが、広げる操作の名前を変えられるようになったとき
  - 見直す時期: ライブラリが、ハンクの行を描き替えられるようになったとき
  - 確認方法: `bun preview` を Chrome で開き、`/items/:ci-files/runs` で、差分の色、字体、行番号の縁を見る
    - 変わらない行の行番号が、半透明でないことも見る
  - 確認方法: `bun dev` で広げる操作を押し、英語のツールチップが出ず、読み上げの名前が日本語であること
  - 確認方法: `bun test tools/build` が通ること
    - 差分の部品の色分けが、YAML のほかの言語を持たない
    - Markdown の色分けが、lowlight の `common` のほかの言語を持たない
      - 言語は `src/client/lib/syntax-highlight.ts` が決める

## インストールのときに動くスクリプト

- スクリプトを動かせる依存は、`package.json` の `trustedDependencies` に書いた lefthook だけである
  - 理由: 書かないと、Bun が既定で信頼する数百のパッケージが、インストールのときに動けるため
    - そのどれかが乗っ取られると、`bun install` だけで、この Mac でコードが動く
  - lefthook は、git のフックを入れるために動かす
  - esbuild と @swc/core のスクリプトは、動かさない
    - 実行ファイルは、OS ごとのパッケージから入るため
- 足す前に、スクリプトなしで動くかを確かめる
- 確認方法: `bun pm untrusted` が、止めたスクリプトを挙げる
