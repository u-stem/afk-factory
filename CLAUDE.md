# afk-factory

席を離れている間に開発が進む、ローカル完結の自作ソフトウェアファクトリ。

Bun + TypeScript 製。サーバーと管理画面を1つのプロセスで動かす。

## コマンド

| 目的                   | コマンド                                                    |
| ---------------------- | ----------------------------------------------------------- |
| 開発サーバー           | `bun dev`                                                   |
| マイグレーションの作成 | `bun run db:generate --name <名前>`                         |
| 開発用の DB の作り直し | `bun run db:reset`                                          |
| 整形                   | `bun fmt`                                                   |
| 整形の確認             | `bun fmt --check`                                           |
| lint                   | `bunx oxlint --deny-warnings`                               |
| 型検査                 | `bunx tsc --noEmit`                                         |
| 依存の向きの検査       | `bunx --bun depcruise --config .dependency-cruiser.cjs src` |
| 未使用コードの検出     | `bunx knip`                                                 |
| テスト                 | `bun test --pass-with-no-tests`                             |
| 依存の脆弱性の検査     | `bun audit`                                                 |

変更を終える前に、上の確認をすべて実行して通すこと。

## ツール

- ランタイムとパッケージ管理には Bun を使う
- `node`、`npm`、`npx`、`yarn`、`pnpm` は使わない
- `.env` は Bun が自動で読み込む。`dotenv` は使わない
- Bun、gh、gitleaks のバージョンは `mise.toml` で固定している。勝手に上げない
- `@tanstack/react-router` は 1.170.18 に固定している。単独で上げない
  - 理由: 1.170.19 以降は router-core 1.171.16 以降を引き込む
  - その開発用のコードは、循環 import の途中でモジュールを読む
  - Bun の開発サーバーが `Cannot read properties of null (reading 'replaceRouteChunk')` で落ちる
  - 見直す時期: Bun の開発サーバーが循環 import を扱えるようになったとき
  - 見直す時期: TanStack がその最上位の参照をなくしたとき
  - 確認方法: `bun dev` を起動して `/settings` を開く
- `bun dev` は `tools/dev/main.ts` を動かす
  - `src/` の下でファイルが増えたか減ったときに、`bun --hot` を起こし直す
  - 理由: Bun の開発用のバンドラーは、起動後に作ったファイルを `@/` の import から解決できない
  - 一度失敗すると、サーバーを起こし直すまで直らない
  - 中身の変更は起こし直さない。HMR に任せる
  - 見直す時期: 起こし直さなくても、Bun が新しいファイルを解決できるようになったとき
  - 確認方法: `bun dev` を動かしたまま、新しいファイルを作って `@/` から import する
- `drizzle-orm` と `drizzle-kit` は 0.x の版に固定している
  - 上げるときは、2つを揃えて上げる
  - 理由: 0.x と 1.x では、マイグレーションのフォルダの構成が違う
  - 確認方法: `bun run db:generate` で新しいファイルができない
  - 確認方法: `bun test` が通る
- esbuild は、`package.json` の `overrides` で 0.25.12 に固定している
  - 理由: drizzle-kit 0.31 が、脆弱性（GHSA-67mh-4wv8-2f99）のある esbuild 0.18 を引き込むため
  - 脆弱性は `bun audit` で除外せず、古い版を入れないことで防ぐ
  - 見直す時期: drizzle-kit が esbuild 0.18 を引き込まなくなったとき（1.0.0-rc.6 は esbuild に依存していない）
  - 0.25.12 は drizzle-kit 自身の範囲（^0.25.4）に入る
  - 0.25.12 は tsx（~0.28.0）と @esbuild-kit/core-utils（~0.18.20）の範囲からは外れる
  - 確認方法: `overrides` を外して `bun install` し、`bun audit` が通ること
- postcss-selector-parser は、`package.json` の `overrides` で 6.1.6 に固定している
  - 理由: @tailwindcss/typography 0.5.20 が、脆弱性（GHSA-rj75-hqrm-r3gf、6.1.5 未満が対象）のある 6.0.10 を厳密に指定しているため
  - 脆弱性は `bun audit` で除外せず、古い版を入れないことで防ぐ
  - 見直す時期: @tailwindcss/typography が、脆弱性のない postcss-selector-parser（6.1.5 以降）を指定したとき
  - 6.1.6 は @tailwindcss/typography 自身の指定（6.0.10 のみ）の範囲から外れる
  - 6.1.6 は 6.0.10 と同じ 6 系で、`bun ui-check` で `prose` が効くことを確かめた
  - 確認方法: `overrides` を外して `bun install` し、`bun audit` が通ること
- `@git-diff-view/react` と `@git-diff-view/file` は 0.1.8 に固定している。上げるときは、2つを揃えて上げる
  - 理由: 差分の部品（`src/client/components/file-diff.tsx`）が、ライブラリの中の作りに頼っているため
  - 広げる操作のボタンを、`button.diff-widget-tooltip` と `data-title` で見つけ、英語の `title` を外して日本語の名前を付けている
  - 作りが変わると、広げる操作が日本語の名前を失い、待たずに出る英語のツールチップが戻る
  - `src/client/styles/diff-view.css` が、ライブラリの色の変数（`--diff-*--`）の名前と、横に貼り付く行番号の作りに頼っている
  - `lowlight` と `highlight.js` は、`@git-diff-view/lowlight` が使う版と揃える（`tools/build/lowlight-yaml.ts` が直に読むため）
  - 見直す時期: ライブラリが、広げる操作の名前を変えられるようになったとき
  - 見直す時期: ライブラリが、ハンクの行を描き替えられるようになったとき
  - 確認方法: `bun ui-check --path /items/:ci-files-id/runs` で、差分の色、字体、行番号の縁を見る
  - 確認方法: `bun dev` で広げる操作を押し、英語のツールチップが出ず、読み上げの名前が日本語であること
  - 確認方法: `bun test tools/build` が通ること（包みに YAML のほかの言語が入らない）
- サーバーのポートの決まりは `docs/guide/running.md` の「起動」にある
- drizzle-kit は `bun run db:generate` で動かす。`bunx drizzle-kit` は使わない
  - 理由: `bunx` は、入っていない版を npm から取りに行くため
  - 生成したマイグレーションは、手で書き換えずにコミットする
  - `--custom` で作った空のマイグレーションだけは、SQL を手で書く。使い方は `docs/development/database.md` の「マイグレーション」にある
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

## コメント

- コメントは日本語で書く
  - JSDoc（`/** */`）も、実装の補足（`//`）も同じ
  - 設定ファイル（`.cjs`、`tsconfig.json`、YAML、TOML、`.gitignore`）のコメントも同じ
- 識別子、エラーメッセージ、ログの文言は英語のまま書く
- 生成されたファイルのコメントは書き換えない（shadcn/ui の部品、`bun-env.d.ts`）
- バージョンの注記（`# v7.0.1` など）は、依存の更新ツールが読むので英語のまま残す
- 書き方は [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html#comments-documentation) に従う
  - 使う人に向けた説明は JSDoc で、実装の補足は `//` で書く
  - 書くのは、コードから読み取れないことだけにする（理由、前提、他のファイルとの対応など）
  - 名前、型、実装を読めば分かることは書かない
  - JSDoc は、最初の1文を要約にする
  - export する関数とフックの JSDoc には、引数を `@param` で、戻り値を `@returns` で書く
    - 型は書かない。TypeScript の型と重複するため
    - 値の意味、単位、既定の扱いなど、名前と型から分からないことを書く
    - 真偽値を返すだけで要約から明らかなときは、`@returns` を省く
  - 内部の小さな関数と React のコンポーネントには、`@param` と `@returns` を付けない

## アーキテクチャ

- 層の構成と依存の規則は `docs/development/architecture.md` にある。ファイルを足す前に読む
- DB の設計（テーブル、制約、マイグレーションの運用）は `docs/development/database.md` にある
- 構成の規則は、dependency-cruiser、oxlint、knip、`src/architecture.medium.test.ts` が検査する
- 違反したら、エラーメッセージに従って直す
- 規則を変えるときは、`docs/development/architecture.md` の「規則を変えるとき」に従う

## フロントエンド

- 画面の決まりは `docs/ui/` にある。画面を作る前に読む
  - 2つ以上の画面やダイアログにまたがる決まりは `docs/ui/principles.md` にある
  - 1つの画面だけが使う決まりは、画面ごとの文書にある
- `Bun.serve()` の HTML imports を使う。`vite` は使わない
- スタイルは Tailwind CSS を使う
- UI 部品は shadcn/ui を使う。追加は `bunx --bun shadcn@latest add <name>`
- `src/client/components/ui/` の部品は、必要がなければ書き換えない
- 画面を変えたら、`bun ui-check` で撮って確かめる
  - 本番モードのサーバーを空いているポートで起動し、`Bun.WebView` で各画面を撮る
  - 開発サーバーとは別に動くので、`bun dev` を止めなくてよい
  - 画面はページの全体を撮る
    - `Bun.WebView` には全体を撮る指定がないので、画面の高さをページの高さまで伸ばしてから撮る
    - 高さの上限は 16384px で、それより長いページはそこで切れる
    - 3回伸ばし直しても高さが落ち着かなければ、警告を出す。失敗にはしない
  - 使うものは、すべて1つの一時フォルダに置き、終わったら丸ごと消す
    - DB は、一時フォルダのファイル（`DATABASE_PATH`）にする。普段使う DB には書かない
    - メモリの DB にしないのは、同じ DB のままサーバーを起動し直すため
    - 複製と実行のフォルダ（`AFK_FACTORY_DATA_DIR`）も、一時フォルダに置く
    - `XDG_DATA_HOME` も一時フォルダにする。claude のログインのフォルダを、利用者のものから外すため
    - サーバーに渡す環境変数は、`PATH`、`HOME`、`USER`、`LANG`、`TMPDIR`、`SHELL` と、ui-check が決めたものだけにする（`tools/ui-check/server-env.ts`）
    - 起動の直後に、ログインのコマンドが一時フォルダを指すことを、API から確かめる。ログインしている間は、画面にコマンドが出ないため
  - 画像は `.ui-check/<実行時刻>/` に保存される
  - 撮った画像は、開いて見て確かめる
  - PR のマージ後に、`.ui-check/` を丸ごと消す（作業用の文書と同じ扱い）
  - 引数なしでは、次を撮る
    - 全画面 × ライトとダーク × 広い幅とスマホの幅
    - 見本を登録する前の、0 件の一覧（未完了と完了の表示）
    - 設定画面の全色
  - 偽の `claude`、偽の `gh`、`git` の包みを、一時フォルダに置き、PATH の先頭に足してサーバーを起動する
    - 本番のコードには、見本のための分岐を入れない。サーバーは、本物と同じ名前の偽物を見つける
    - 本物の claude、GitHub、利用者の `~/.claude`、利用者の git と gh の設定には触れない
    - 偽物は、サーバーの子の限られた環境で動くので、置き場の絶対パスを、書き出すときにスクリプトに埋め込む
    - bun は絶対パスで呼ぶ。エージェントの PATH からは `/mise/installs/` が除かれるため
  - 偽の `claude` は `tools/ui-check/fake-claude.ts` にある
    - `auth status --json` には、ログインしている（期限は20日後）と答える
    - `-p` の呼び出しには、`system/init`、`rate_limit_event`（5時間の枠の 34%）、`result` を stream-json で出す
    - `system/init` は、渡された引数と拡張のフォルダから作るので、ファクトリーの突き合わせを通る
    - `--json-schema` があれば、PR の題と本文を `structured_output` で返す
    - それ以外は、作業のフォルダの `ui-check-agent.json` の `mode` に従う
    - `commit` は、1行のファイルを足し、末尾の行を付けてコミットする
    - `sleep` は、止められるまで待つ
    - `workflow` は、`.github/workflows/ci.yml` に secrets を使うステップを足し、末尾の行を付けてコミットする
  - 偽の `gh` は `tools/ui-check/fake-gh.ts` にある
    - PR の作成と、PR の状態の問い合わせにも答える
    - PR の状態は、置き場の `pr-<番号>` に書く。なければ開いている
    - `api graphql` は、ログインしているユーザーを `kumo-labs`、所属する組織を `acme` として答える
      - リポジトリとして答えるのは、置き場（bare リポジトリ）があるものだけである
      - 一覧、ID で引く問い合わせ、名前で引く問い合わせに答える
      - 名前で引いたリポジトリの、classic なブランチの保護のルール（`branchProtectionRules`）にも答える
      - 既定のブランチのワークフローのフォルダの項目を読む問い合わせにも答える
        - 置き場があるリポジトリには、`ci` の `workflows` の直下のファイルを、項目として答える
        - ワークフローがなければ、フォルダがないと答える
        - 置き場がないリポジトリには、NOT_FOUND で答える
      - ワークフローのファイルの中身を読む問い合わせ（`object(oid:`）にも答える
        - 中身は、オブジェクトの ID で引く。ID は、パスから決まる 40 桁の 16 進にする
        - 知らない ID には、null で答える
        - 置き場がないリポジトリには、NOT_FOUND で答える
      - ID は、`R_` に `owner/name` の base64url を続けたものにする
    - リポジトリの権限、アーカイブ、非公開は、置き場の `repos/<owner>/<name>.json` に書く
      - なければ、権限は `ADMIN`、アーカイブなし、公開にする
      - 知らない項目名があると、偽の gh が失敗する。書き間違えが、既定に黙って戻らないため
    - `api repos/...` の REST の問い合わせ（CI の設定）にも答える
      - リポジトリとして答えるのは、置き場（bare リポジトリ）があるものだけである
      - ほかのリポジトリには、gh と同じく HTTP 404 で答える
      - 一覧は1ページにまとめ、`--slurp` の形（ページの配列）で返す
      - ruleset の一覧と、1つの中身にも答える
      - 知らない ID の ruleset には、HTTP 404 で答える
      - owner が `kumo-labs` なら `User`、それ以外は `Organization` と答える
      - 付けてよい引数は、`--paginate` と `--slurp` だけである
      - `-X`、`-f`、`--input` が付いた呼び出しには、偽の gh が 2 で終わる
      - CI のもの以外のパスには、リポジトリがなくても、偽の gh が 2 で終わる
      - ユーザーのリポジトリの組織の secrets にも、偽の gh が 2 で終わる。サーバーが問い合わせないため
    - リポジトリの CI の設定は、置き場の `repos/<owner>/<name>.json` の `ci` に書く
      - 書けるのは、Actions の有無、secrets の名前、Environment とその secrets の名前、`GITHUB_TOKEN` が write か、既定のブランチのワークフロー（パスと中身）
      - Environment ごとに、保護したブランチだけに絞るか（`protectedBranches`）も書ける
      - classic なブランチの保護のルールの名前の形（`protectionRules`）も書ける
      - ruleset（`rulesets`）も書ける
        - 各 ruleset には、対象の名前の形（`include`）を書く
        - `enforcement` は、省けば有効（`active`）にする
        - `target` は、省けばブランチ（`branch`）にする
        - ID は、書いた順に 1 から振る
      - なければ、Actions は有効、secrets と Environment はなし、`GITHUB_TOKEN` は read（安全）にする
      - classic なルールと ruleset も、なければなしにする
      - ワークフローも、なければなしにする
      - Environment は、`protectedBranches` が真でなければ、使えるブランチを絞らないものとして答える
      - 組織の secrets は、いつもなしと答える
      - `ci` に知らない項目名があると、偽の gh が失敗する。書き間違えが、安全な既定に黙って戻らないため
  - `git` の包みは、`https://github.com/<owner>/<name>.git` を一時フォルダの bare リポジトリに置き換えて、本物の git を動かす
    - 利用者の git の設定の代わりに、ui-check が書いた設定を読ませる
    - ほかの形で github.com を含む引数があれば、git を動かさずに失敗する。本物の GitHub に出ないため
  - origin は `tools/ui-check/origins.ts` が作る
    - 見本のプロダクト「ストア」の5つのリポジトリを、bare で作る
    - 見本のプロダクト「ブログ」の3つのリポジトリも、bare で作る
    - 「ブログ」のリポジトリは、手で触ったときに、同期のエラーがログに出続けないために作る
    - store-web は検証が通る
    - store-api は検証が通らない
    - store-admin は、偽の `claude` が止められるまで待つ
    - store-docs には `.afk-factory/config.json` がない
    - blog-worker の bare リポジトリには、最初から `.github/workflows/ci.yml` を置く
    - blog-worker は、偽の `claude` がワークフローを書き換え、push の前に、ワークフローの変更で一時停止になる
    - blog-api の CI には、`pull_request_target` で動くワークフローを1つ持たせる
  - 0 件の画面を撮った後に、見本を登録して実行を流し（`tools/ui-check/flow.ts`）、残りの画面を撮る
    - 見本は `tools/ui-check/seed.ts` にある
    - 状態は、DB を直接書き換えずに、サーバーの着手、検証、PR の作成と取り込みを通して作る
    - 各待ちは、API を 500ms ごとに読む
    - 各待ちは、未完了の一覧と完了の一覧の両方を読む。完了と中止になった項目は、未完了の一覧から外れるため
    - 各待ちは、120 秒を超えたら、揃わない状態を添えて失敗する
    - 登録する順は、プロダクト、作業項目
    - リポジトリは、候補の一覧の API から ID を引き、登録の API に ID を渡して登録する
    - プロダクトは、作業項目より先に登録する
      - 作業項目の一部に、見本のプロダクトを付けるため
      - 付けるのは、行のプロダクト名と、詳細の属性を撮るため
    - 作業項目の一部に、リポジトリを選んだものを含める
      - 詳細のリポジトリの属性を撮るため
    - 「ストア」の4項目を流し、3つを確認待ちに、1つを失敗にする
    - 「ストア」の4項目の後に、blog-worker の項目を流し、push の前で、ワークフローの変更で一時停止にする
      - 枠は1つなので、自動進行を入れる前に、「ストア」の4項目の後に足す
      - 一時停止の実行は枠を使わないので、後の着手を止めない
      - blog-worker の CI は安全で、受け入れ済みではないので、起動し直してもファクトリーは再開を試さない
    - 確認待ちの2つの PR を、偽の `gh` の置き場で、マージ済みと閉じたものにする
    - プロダクトを登録した後に、store-mobile の権限を、偽の `gh` の置き場で読むだけに下げる
      - 着手の前の確かめで、「リポジトリに push できません」の印が付く項目を撮るため
      - 登録は確かめた結果を覚えないので、最初の着手の確かめで、下げた権限に気づく
    - プロダクトを登録する前に、blog-api の CI に、偽の `gh` の置き場で secret を持たせる
      - 登録の直後の確かめで、判断の要る結果を記録させるため
      - 設定の画面で、blog-api の行の下の箱を撮るため
    - blog-api を選んだ「ブログ」の項目を、store-admin の項目より上に足す
      - 着手の前の確かめで、CI の印が付く項目を撮るため
      - 「ブログ」のほかの項目は、store-admin の項目が動き続けるので、着手の確かめまで届かない
    - サーバーを起動し直す。起動の直後の PR の取り込みで、完了と中止になる
    - 起動し直すのは、次の取り込みが5分後で、待てないため
    - 失敗の項目をやり直す。もう一度失敗し、実行が2回になる
    - やり直すのは、起動し直して消えた5時間の枠の使用率を、もう一度受け取るため
    - store-admin の2項目を、エージェントが実装に入った後に、API から一時停止と中止にする
      - 実装の段階で止まった画面を撮るため
    - 最後に、次の状態で残る
      - 設定のない項目に、着手できない印が付く
      - store-mobile の項目に、着手できない印が付く
      - blog-api の項目に、CI の印が付く
      - store-admin の1項目が、一時停止になる
      - store-admin の1項目が、中止になる
      - store-admin の1項目が、進行中になる
      - blog-worker の1項目が、ワークフローの変更で一時停止になる
      - 「ブログ」の最後の項目が、保留になる
    - サイドバーは、登録の前の画面でプロダクト 0 件を、後の画面でプロダクトありを撮る
  - 詳細の画面は、14の置き場を、登録した見本の ID に差し替えて撮る
    - `/items/:id`: 説明の長い、待機中の項目
    - `/items/:failed-id`: 検証が通らずに失敗した項目
    - `/items/:review-id`: PR を作って確認待ちになった項目
    - `/items/:running-id`: エージェントが動いている途中の項目
    - `/items/:blocked-id/runs`: 設定のファイルがなく、着手できない印の付いた待機中の項目の、実行のタブ（実行がまだない本文の上の知らせの枠）
    - `/items/:no-push-id/runs`: 権限を外したリポジトリを使い、「リポジトリに push できません」の印の付いた待機中の項目の、実行のタブ
    - `/items/:ci-exposure-id/runs`: CI の判断が要るリポジトリを使い、CI の印の付いた待機中の項目の、実行のタブ
    - `/items/:ci-files-id/runs`: ワークフローの変更で、push の前に一時停止にした項目の、実行のタブ（「ワークフローの変更」の節）
    - `/items/:failed-id/runs`: 失敗した項目の、実行のタブ（2回の失敗）
    - `/items/:review-id/runs`: 確認待ちの項目の、実行のタブ（成功した回。PR は右の欄にだけ出る）
    - `/items/:running-id/runs`: 進行中の項目の、実行のタブ（進行中の回）
    - `/items/:paused-id`: 利用者が一時停止した項目
    - `/items/:paused-id/runs`: 一時停止した項目の、実行のタブ（一時停止した回）
    - `/items/:canceled-id`: 利用者が中止した項目
    - `/items/:…` の6つは、説明のタブを撮る
  - プロダクトのページと、その設定の画面は、5つの置き場を、登録した見本の ID に差し替えて撮る
    - `/products/:id`: リポジトリと作業項目のあるプロダクトのページ
    - `/products/:empty-id`: リポジトリも作業項目もないプロダクトのページ
    - `/products/:id/settings`: リポジトリのあるプロダクトの、設定の画面（blog-api の行の下の、CI の判断が要る箱）
    - `/products/:empty-id/settings`: リポジトリのないプロダクトの、設定の画面
    - `/products/:store-id/done`: 「ストア」のプロダクトのページの、完了の表示（完了と中止の行）
  - 全体の完了の表示は、`/done` で撮る
  - 完了の表示の「さらに表示」は撮らない。ブラウザで確かめる
    - 見本の終わった項目は3つで、ボタンが出る 51 件に届かないため
  - 利用の上限で一時停止した画面は撮らない。ブラウザで確かめる
    - 利用の上限は、解除まですべての着手を止めるので、進行中の画面と同じ流れの中で作れないため
  - 中止のトーストの「元に戻す」は撮らない。ブラウザで確かめる
  - リポジトリの CI の、受け入れ済みの表示と、まだ調べていない表示（「CI をまだ確かめていません」）と、受け入れの確認のダイアログは撮らない。ブラウザで確かめる
  - `--path`、`--theme`、`--accent`、`--width` で絞れる（例: `bun ui-check --path /settings --accent yellow`）
    - 詳細の画面は、14の置き場のどれかを `--path` に渡して絞る（例: `--path /items/:failed-id/runs`）
    - プロダクトのページと設定の画面は、5つの置き場のどれかを `--path` に渡して絞る（例: `--path /products/:empty-id`）
    - 絞っても、見本の後の画面を撮るなら、実行を流す
  - サーバーの PATH から gitleaks が見つからなければ、起動の前に失敗する
    - サーバーは、gitleaks がないと着手しないため
  - サーバーが起動してから 30 秒以内に URL を出さなければ、失敗する
  - 終わると、サーバーを止め、偽の `claude` が一緒に止まったことを確かめる
    - サーバーは、エージェントをプロセスグループごと止める。その止め方が効いているかを確かめるため
  - 失敗、時間切れ、Ctrl-C のどれで終わっても、サーバー、偽の `claude`、一時フォルダを残さない
  - 追加のダイアログは撮らない。ブラウザで開いて確かめる
  - CI の受け入れのダイアログの進め方の選択、止めて進めている行、「push してよい」の後の動き、差分の前後の行を広げる操作、大きなファイルを開く操作は撮らない。ブラウザで確かめる
  - リポジトリの登録の、開いた候補の一覧は撮らない。ブラウザで開いて確かめる
  - リポジトリを外すときの確認のダイアログは撮らない。ブラウザで開いて確かめる
  - 画面で `console.error` が出たら失敗する
  - 起動中に `console.error` を通らず投げられた例外は検知できない
  - 落ちた画面はタイムアウトとして現れ、`-timeout.png` の画像が保存される
  - 「自動」テーマ、ちらつき、動きは撮れない。必要ならブラウザで確かめる
  - 経った時間の表示は、流すたびに変わる
  - `Bun.WebView` は実験的な API なので、Bun の版を上げたらこの道具も動くか確かめる

## 依存

- 依存は、使い始めるときに追加する。先回りして入れない
- Bun の標準機能で足りるなら追加しない
- 追加したら `bunx knip` を通す
- `knip.json` の `ignoreDependencies` で警告を隠さない
  - 例外は、knip が読めない設定ファイルからだけ参照される依存（`bunfig.toml` の `bun-plugin-tailwind` など）

## テスト

- `bun:test` を使う。テストは対象のファイルの隣に置く
- ファイル名でサイズを示す。small は `*.small.test.ts`、medium は `*.medium.test.ts`
  - サイズの定義と分け方は `docs/development/testing.md` にある
- 1つの `test` に1つの振る舞いを書く。同じ振る舞いの入力の違いは `test.each` の表にする
  - 書き方は `docs/development/testing.md` にある
- 判断を含むロジックにテストを書く。ライブラリを呼ぶだけのコードや生成された UI 部品には書かない
- CI を通すために、既存のテストを削除、スキップ、弱体化しない
- テストが読み込んだ `src/` のファイルは、文、分岐、関数、行のカバレッジをすべて 100% にする
  - 基準と仕組みは `docs/development/testing.md` にある
- 一部のテストだけを流すときや、エラーの行番号を調べるときは、`COVERAGE=off bun test ...` で計測を外す

## コミット

- Conventional Commits に従い、英語で書く（例: `feat: add job queue`）
- 1つのコミットには、1つの目的の変更だけを含める
- `--no-verify` などでフックを回避しない

## プルリクエスト

- `.github/pull_request_template.md` を読み、各欄のコメントに従って日本語で書く

## 文書

- 人が読めるように書く。1行に複数の事柄を詰め込まず、1つの箇条書きには1つの事柄だけを書く
- 文書は日本語で書く
- README と `docs/guide/` は です・ます調、ほかの `docs/` は だ・である調で書く
  - 利用者向けの説明は、README の文体を保つため
- 仕様書や実装計画などの作業用の文書は `docs/superpowers/` に置く
- 作業用の文書はコミットしない（`.gitignore` で除外している）
- 作業用の文書を消す前に、残す決まりを1つずつ SSOT へ振り分ける
  - 行き先は、事実の種類ごとに1つだけ決める
    - 種類ごとの行き先は、`docs/README.md` の「SSOT の一覧」にある
    - 文書のフォルダは、次の4つである
      - `docs/guide/`: 使い方
      - `docs/factory/`: ファクトリーの振る舞い
      - `docs/development/`: 開発の決まり
      - `docs/ui/`: 画面の決まり
  - コードとテストを読めば分かることは、どこにも書かずに捨てる
  - 同じ事実を2か所に書かない。既にある SSOT と重なるなら、そちらを直す
  - 経緯は書かない。経緯はコミットと PR の本文に残る
- PR のマージ後に、その PR の作業用の文書を消す
- 画面の決まりを変えたら、同じコミットで `docs/ui/` を直す
  - コードと文書が、食い違ったまま残らないようにするため

## 参考

Bun の API の詳細は `node_modules/bun-types/docs/**.mdx` にある。
