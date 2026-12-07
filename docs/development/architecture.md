# アーキテクチャの規則

この文書が、構成と依存の規則の SSOT である。

「道具で強制する規則」は、`.dependency-cruiser.cjs`、`.oxlintrc.json`、`knip.json`、`src/architecture.medium.test.ts` が機械的に強制する。
この文書と実装が食い違ったら、実装の側を直す。

## 全体

- サーバーは `src/server/` に、フロントエンドは `src/client/` に、CLI は `src/cli/` に置く
- フロントエンドと CLI が、同じ言葉で話すための純粋な部品は `src/shared/` に置く
- サーバーはクリーンアーキテクチャの4つの層に分ける
- フロントエンドは機能ごとに分ける（bulletproof-react と同じ形）
- CLI は、動いているサーバーの API を呼ぶ HTTP の client である。DB にもユースケースにも触れない

## 道具で強制する規則

### サーバーの依存

依存は内側に向かってだけ許す。

| 場所                     | 置くもの                     | import してよい相手                                            | 外部パッケージ |
| ------------------------ | ---------------------------- | -------------------------------------------------------------- | -------------- |
| `server/domain/`         | エンティティ、値オブジェクト | `server/domain`                                                | 禁止           |
| `server/application/`    | ユースケース、ports          | `server/application`、`server/domain`                          | 禁止           |
| `server/infrastructure/` | ports の実装                 | `server/infrastructure`、`server/application`、`server/domain` | 許可           |
| `server/presentation/`   | HTTP と MCP の入口           | `server/presentation`、`server/application`、`server/domain`   | 許可           |
| `server/main.ts`         | 組み立ての起点               | サーバーの4つの層、`client/index.html`                         | 許可           |

### サーバーで禁止する global

`server/domain` と `server/application` では、import を通さない入出力も禁止する。

| 禁止する global                                               | 代わりの方法                               |
| ------------------------------------------------------------- | ------------------------------------------ |
| `Bun`、`fetch`、`process`、`crypto`、`performance`、`console` | ports を通して入出力し、値を引数で受け取る |
| `Date`                                                        | 時刻を引数か `Clock` の ports で受け取る   |
| `setTimeout`、`setInterval`                                   | ports を通して予定を組む                   |
| `globalThis`、`self`、`window`                                | 使わない                                   |
| `require`                                                     | `import` を使う                            |

- `Date` を型として使うことは禁止しない

### フロントエンドの依存

| 場所                                                                        | 置くもの                                           | import してよい相手                              |
| --------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------ |
| `client/components/`、`client/hooks/`、`client/lib/`                        | 機能をまたいで使う部品、フック、関数（共有）       | 共有、外部パッケージ                             |
| `client/features/<機能名>/{api,components,hooks,lib}/`                      | 1つの機能の API 呼び出し、部品、フック、純粋な関数 | 同じ機能、共有、外部パッケージ                   |
| `client/app/`                                                               | `App.tsx`、プロバイダー、ルーティング              | `client/app`、機能、共有、外部パッケージ         |
| `client/main.tsx`                                                           | 起点。描画するだけ                                 | `client/app`、`client/index.css`、外部パッケージ |
| `client/index.html`、`client/index.css`、`client/styles/`、`client/assets/` | HTML、CSS、それらが参照する画像などのファイル      | —                                                |
| `client/pwa/`                                                               | サービスワーカー、manifest、通知のアイコン         | —（どこからも import しない）                    |

- 依存は「共有 → 機能 → app」の一方向にだけ許す
- 機能から別の機能は import しない
- 機能の中は `api/`、`components/`、`hooks/`、`lib/` のどれかに置く

### 共有の依存

| 場所          | 置くもの                                                       | import してよい相手                                                     |
| ------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `src/shared/` | 画面と `afkctl` が同じ言葉と書き方で話すための、純粋な関数と文 | `shared`、`hono` の型、`server/presentation` の型（`import type` だけ） |

- `shared` は、DOM、React、Bun の API、Node の組み込みを使わない
  - 値は引数で受け取り、時刻や時間帯も引数で受け取る
  - oxlint が `Bun`、`process`、`document` などの global を、dependency-cruiser が Node の組み込みと React の import を断る
  - dependency-cruiser は、`hono` の値の import も断る。`import type` だけを許す
- `shared` から、`client`、`cli`、`server`（`server/presentation` の型を除く）は import しない
- `client` と `cli` は、`shared` を import できる
  - 画面と `afkctl` の両方が使う言葉は、`shared` に1つだけ持つ。それぞれに写さない
  - 片方だけが使うものは、置かない。端末だけのものは `cli` に、DOM と React に触れるものは `client` に置く
- `server` から、`shared` は import しない
  - サーバーは、画面や端末向けの言葉を持たない。必要が生じたら、そのとき規則を変える
- API の応答の型は、`shared/api-types.ts` が `AppType` から導く
  - `client/features/*/api` と `cli` は、そこから読み、同じ名前で導き直さない。その機能や端末だけが使う型（リクエストの本文、機能ごとの結果など）は、それぞれに置く

### CLI の依存

| 場所       | 置くもの                                          | import してよい相手                                                               |
| ---------- | ------------------------------------------------- | --------------------------------------------------------------------------------- |
| `src/cli/` | `afkctl` の引数の解釈、API の呼び出し、出力の整形 | `cli`、`shared`、外部パッケージ、`server/presentation` の型（`import type` だけ） |

- `cli` から、`server` のほかの層と `client` は import しない
- `server` と `client` から、`cli` は import しない
- 入口は `src/cli/main.ts` で、端末と環境を渡すだけにする。判断は `run.ts` 以下に置く
  - `bin/afkctl` が、リポジトリの Bun でこのファイルを動かす。リポジトリに `node_modules` がなければ、動かさずに止める。Bun には、足りないパッケージを自動で入れさせない（`--no-install`）

### サーバーとフロントエンドの境界

- `client/features/<機能名>/api/`、`shared/`、`cli/` だけが、`server/presentation` の型を `import type` で参照できる
- それ以外の、client から server への import は禁止する
- server から client への import は、`server/main.ts` が `client/index.html` を読み込む1か所だけ
- `client/pwa/` のファイルは、import せずに、`server/presentation/pwa-routes.ts` が `Bun.file` で読んで、決まったパスで配る
  - 置き場は `server/main.ts` が渡す
  - サービスワーカーは、ページと別のファイルとして動くので、ほかのファイルを import しない
  - サービスワーカーのソース（`sw.ts`）は TypeScript で、型検査と lint を受ける。配るときに型を外す

### 外部パッケージ

- 外部パッケージとは、`package.json` の `dependencies` と、Bun・Node の組み込み（`bun`、`bun:*`、`node:*`）を指す
- 本番のコードから、`devDependencies` と、解決できない import は使わない

### ファイルの置き場所

- `src/` のファイルは、上の表のどこかに置く
- 表にない場所のファイルは、import されていれば dependency-cruiser が、どこからも使われていなければ knip が検出する

### import とテスト

- `../` で始まるパスは書かない。親や別のディレクトリのファイルは `@/` で import する
- 本番のコードから、テストファイル（`*.test.*`）と、テストだけが使う補助（`*.test-support.*`）を import しない
  - 補助とは、偽のサーバーや偽の `document` のように、テストだけが使うコードである
  - 名前に `.test-support` を付けると、dependency-cruiser が本番のコードからの import を断る
- テストファイル自身と補助には、依存の向きと global の規則を掛けない
- テストファイルが import するファイルには、置き場所の規則が掛かる

### 規則の抜け道をふさぐ規則

- dependency-cruiser には、コードの中で規則を外す仕組みがない
- oxlint の上の規則は、抑止コメントで外さない
- lint の設定はリポジトリ直下の `.oxlintrc.json` だけに置く。入れ子の設定や `.eslintignore` は置かない

## 設計の指針

道具では強制しない。レビューと規約で守る。

### サーバー

- ユースケースは1ファイルに1つ置く
- ports は `application/ports/` に置く。例は `WorkItemRepository`、`Clock`
- ports は、ユースケースが必要とする形で application が決める。infrastructure はそれに従う
- infrastructure には、`bun:sqlite` や、`Bun.spawn` で動かす `claude`、`gh`、`git` などを使う実装を置く
- presentation は、入力を `zod` で検証し、ユースケースを呼び、レスポンスに変換する
- presentation は、ユースケースを `main.ts` から受け取る
- presentation の入口は、画面の API（`api.ts`）と MCP の入口（`mcp.ts`）の2つである
  - どちらも `requestGuard` を掛ける
  - MCP の入口は、`/mcp` の1つのパスだけで POST を受ける。状態を持たず、要求ごとに作って閉じる
  - MCP の入口が受け取るユースケースは、`ApiUseCases` から選んだものと、MCP のために作った追加と自動進行を止める関数だけにする
    - 渡さない操作の一覧と理由は、[docs/guide/mcp.md](../guide/mcp.md) の「渡していない操作」にある
  - 作業項目を作った入口（`source`）は、入口の presentation が決めて渡す
    - MCP の入口は、いつも `mcp` に決める。リクエストの本文からは受け取らない
    - 画面の API は、既定で `ui` に決める。CLI だけは、本文の `source` で `cli` と名乗れる。ほかの値は 400 にする
      - 名乗りの扱いは、[docs/guide/safety.md](../guide/safety.md) にある
    - 入口ごとの違い（MCP の追加の上限など）は、`main.ts` が、入口ごとに包んだユースケースで足す
  - MCP の入口は、本文を SDK に渡す前に読む。バッチは断り、処理には時間の上限を掛ける
  - idleTimeout を外すのは、検査を通り、本文を読み終えた後である
  - ツールの入力の形は、`api.ts` の zod の定義を土台にする。ツールの入力として見せる決まり（選べる値、上限、形）は、domain の値から作り、値を写して書かない
  - ツールの結果の形は、`mcp-results.ts` の zod の定義に1つだけ持つ。`outputSchema` と、結果を作るときの解きに、同じ定義を使う
    - 定義にない項目は、結果に出ない
  - どの操作を、画面、CLI、MCP のどの入口に出すかは、[entries.md](./entries.md) にある
- `import.meta` を通した読み込みや環境変数の参照（`import.meta.require`、`import.meta.env` など）も、内側の層では使わない

### DB

- テーブル定義は `server/infrastructure/db/schema.ts` に置く
  - drizzle-kit が読むので、`@/` を import しない
- マイグレーションは `server/infrastructure/db/migrations/` に置く
- DB を開く関数（`openDatabase`）と、DB の場所を決める関数（`resolveDatabasePath`）は `server/infrastructure/db/` に置く
  - `main.ts` とテストの両方が `openDatabase` を使う
- 開発用の DB を作り直してよいかを決める関数（`resetRefusal`、`resetRefusalOnDisk`）も `server/infrastructure/db/` に置く
  - `tools/db/reset.ts` と `main.ts` の両方が使う
  - `main.ts` は `tools/` を import できないため
- DB の設計（テーブル、制約、マイグレーションの運用）は `docs/development/database.md` にある
- DB に書き込むのは、サーバーのプロセスだけにする
  - 画面のほかに入口（CLI や MCP など）を足すときも、DB を直接開かず、API かユースケースを通す
  - CLI は、API を通す。MCP の入口は、ユースケースを通す

### フロントエンド

- API の型は Hono RPC で共有する
  - RPC の型は、`server/presentation/api.ts` の `AppType` である
- 判断を含む純粋な関数は、機能の `lib/` に置く
- フックは、機能の `hooks/` に置く
- 自分のサーバーの応答なので、client では応答を `zod` で検証しない
- shadcn/ui の部品は `client/components/ui/` に、`cn` は `client/lib/utils.ts` に置く
- どの画面からでも開くダイアログは、`client/app/app-shell.tsx` に置く
  - 開閉の状態は、機能の `hooks/` にモジュールで1つだけ持つ
  - 共有の部品（コマンドパレットなど）からは、app が渡す関数で開く

### 共通

- テストは、対象のファイルの隣に置く
- `Math.random()` など、実行のたびに変わる値は、内側の層では引数で受け取る
- 抑止コメントを複数行のブロックコメントで書かない。構造のテストは1行目しか見ない

## 強制の仕組み

| 道具                              | 検査すること                                                                                                                                                                                 |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| dependency-cruiser                | 依存の向き、機能をまたぐ import、境界、`shared` が純粋なこと、`cli` が `server` の内側と `client` に触れないこと、外部パッケージ、テストファイルの import、表にない場所のファイルへの import |
| oxlint                            | サーバーの内側の層と `shared` での global の使用、`../` で始まる import                                                                                                                      |
| knip                              | どこからも使われていないファイル。`client/pwa/sw.ts` は、`Bun.file` で読むので、`cli/main.ts` は、`bin/afkctl` から動くので、`knip.json` の `entry` に置く                                   |
| `src/architecture.medium.test.ts` | oxlint の規則を外す抑止コメント、リポジトリ直下以外の lint の設定ファイル、テストファイルのサイズの表示、small のテストでの入出力                                                            |

### 構造のテスト（`src/architecture.medium.test.ts`）

- 構造を検査するテストであり、機能の振る舞いのテストではない
- `src/` 全体が対象なので、`src/` の直下に置く。テストを対象の隣に置く指針の例外である
- テストファイルのサイズの検査は、`src/` に加えて `tools/` のテストにも掛かる
- 製品のコードを import しないので、カバレッジの対象にならない

### Git のフック

- clone した後に、`bunx lefthook install` で入れる
- 何を、いつ検査するかの SSOT は `lefthook.yml` である

## 規則を変えるとき

- この文書と、`.dependency-cruiser.cjs`、`.oxlintrc.json`、`knip.json`、`src/architecture.medium.test.ts` を同じ PR で揃えて直す
- 検査の実行のされ方を変えるときは、`lefthook.yml`、`.github/workflows/ci.yml`、CLAUDE.md の確認コマンドも揃える
- 設定ファイルを変えたら、PR の「見てほしい点」に必ず書く
