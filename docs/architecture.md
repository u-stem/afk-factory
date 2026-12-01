# アーキテクチャの規則

日本語 | [English](./architecture.en.md)

この文書が、構成と依存の規則の正本である。

「道具で強制する規則」は、`.dependency-cruiser.cjs`、`.oxlintrc.json`、`knip.json`、`src/architecture.medium.test.ts` が機械的に強制する。
この文書と実装が食い違ったら、実装の側を直す。

## 全体

- サーバーは `src/server/` に、フロントエンドは `src/client/` に置く
- サーバーはクリーンアーキテクチャの4つの層に分ける
- フロントエンドは機能ごとに分ける（bulletproof-react と同じ形）

## 道具で強制する規則

### サーバーの依存

依存は内側に向かってだけ許す。

| 場所                     | 置くもの                     | import してよい相手                                            | 外部パッケージ |
| ------------------------ | ---------------------------- | -------------------------------------------------------------- | -------------- |
| `server/domain/`         | エンティティ、値オブジェクト | `server/domain`                                                | 禁止           |
| `server/application/`    | ユースケース、ports          | `server/application`、`server/domain`                          | 禁止           |
| `server/infrastructure/` | ports の実装                 | `server/infrastructure`、`server/application`、`server/domain` | 許可           |
| `server/presentation/`   | HTTP の入口                  | `server/presentation`、`server/application`、`server/domain`   | 許可           |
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

| 場所                                                                        | 置くもの                                      | import してよい相手                              |
| --------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------ |
| `client/components/`、`client/hooks/`、`client/lib/`                        | 機能をまたいで使う部品、フック、関数（共有）  | 共有、外部パッケージ                             |
| `client/features/<機能名>/{api,components,hooks}/`                          | 1つの機能の API 呼び出し、部品、フック        | 同じ機能、共有、外部パッケージ                   |
| `client/app/`                                                               | `App.tsx`、プロバイダー、ルーティング         | `client/app`、機能、共有、外部パッケージ         |
| `client/main.tsx`                                                           | 起点。描画するだけ                            | `client/app`、`client/index.css`、外部パッケージ |
| `client/index.html`、`client/index.css`、`client/styles/`、`client/assets/` | HTML、CSS、それらが参照する画像などのファイル | —                                                |

- 依存は「共有 → 機能 → app」の一方向にだけ許す
- 機能から別の機能は import しない
- 機能の中は `api/`、`components/`、`hooks/` のどれかに置く

### サーバーとフロントエンドの境界

- `client/features/<機能名>/api/` だけが、`server/presentation` の型を `import type` で参照できる
- それ以外の、client から server への import は禁止する
- server から client への import は、`server/main.ts` が `client/index.html` を読み込む1か所だけ

### 外部パッケージ

- 外部パッケージとは、`package.json` の `dependencies` と、Bun・Node の組み込み（`bun`、`bun:*`、`node:*`）を指す
- 本番のコードから、`devDependencies` と、解決できない import は使わない

### ファイルの置き場所

- `src/` のファイルは、上の表のどこかに置く
- 表にない場所のファイルは、import されていれば dependency-cruiser が、どこからも使われていなければ knip が検出する

### import とテスト

- `../` で始まるパスは書かない。親や別のディレクトリのファイルは `@/` で import する
- 本番のコードから、テストファイル（`*.test.*`）を import しない
- テストファイル自身には、依存の向きと global の規則を掛けない
- テストファイルが import するファイルには、置き場所の規則が掛かる

### 規則の抜け道をふさぐ規則

- dependency-cruiser には、コードの中で規則を外す仕組みがない
- oxlint の上の規則は、抑止コメントで外さない
- lint の設定はリポジトリ直下の `.oxlintrc.json` だけに置く。入れ子の設定や `.eslintignore` は置かない

## 設計の指針

道具では強制しない。レビューと規約で守る。

### サーバー

- ユースケースは1ファイルに1つ置く
- ports は `application/ports/` に置く。例は `JobRepository`、`Clock`
- ports は、ユースケースが必要とする形で application が決める。infrastructure はそれに従う
- infrastructure には、`bun:sqlite`、エージェント SDK、`Bun.spawn` などを使う実装を置く
- presentation は、入力を `zod` で検証し、ユースケースを呼び、レスポンスに変換する
- presentation は、ユースケースを `main.ts` から受け取る
- `import.meta` を通した読み込みや環境変数の参照（`import.meta.require`、`import.meta.env` など）も、内側の層では使わない

### DB

- テーブル定義は `server/infrastructure/db/schema.ts` に置く
  - drizzle-kit が読むので、`@/` を import しない
- マイグレーションは `server/infrastructure/db/migrations/` に置く
  - `bun run db:generate` で作り、生成物をそのままコミットする
  - 生成物は `bun fmt` の対象から外している（`bunfig.toml`）
  - マイグレーションは前進だけにする。戻すときは、退避した DB から復元する
- 種別と状態の列に CHECK 制約を付けない
  - 値を足すたびに、SQLite のテーブルの作り直しが起きるのを避けるため
  - 不正な値は、読み戻すときに infrastructure で弾く
- 並び順の列に UNIQUE 制約を付けない
  - 後の振り直しで、途中の行がぶつかるのを避けるため
  - 同じ値なら、ID の順に並べる
- STRICT テーブルにしない
  - drizzle-kit が生成できないため
  - 手で足しても、テーブルの作り直しで消えるため
- 日時は、ミリ秒の整数（`timestamp_ms`）で持つ
  - 秒単位だと、同じ秒の中の順番が崩れるため
  - DB の既定値は付けない。時刻の正本は Clock の ports である
- 外部キーは `ON DELETE RESTRICT` にする
  - 親が消えようとしたら、黙って子を消さずにエラーで止めるため

### フロントエンド

- API の型は Hono RPC で共有する
- 自分のサーバーの応答なので、client では応答を `zod` で検証しない
- shadcn/ui の部品は `client/components/ui/` に、`cn` は `client/lib/utils.ts` に置く

### 共通

- テストは、対象のファイルの隣に置く
- `Math.random()` など、実行のたびに変わる値は、内側の層では引数で受け取る
- 抑止コメントを複数行のブロックコメントで書かない。構造のテストは1行目しか見ない

## 強制の仕組み

| 道具                              | 検査すること                                                                                                                      |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| dependency-cruiser                | 依存の向き、機能をまたぐ import、境界、外部パッケージ、テストファイルの import、表にない場所のファイルへの import                 |
| oxlint                            | サーバーの内側の層での global の使用、`../` で始まる import                                                                       |
| knip                              | どこからも使われていないファイル                                                                                                  |
| `src/architecture.medium.test.ts` | oxlint の規則を外す抑止コメント、リポジトリ直下以外の lint の設定ファイル、テストファイルのサイズの表示、small のテストでの入出力 |

### 構造のテスト（`src/architecture.medium.test.ts`）

- 構造を検査するテストであり、機能の振る舞いのテストではない
- `src/` 全体が対象なので、`src/` の直下に置く。テストを対象の隣に置く指針の例外である
- テストファイルのサイズの検査は、`src/` に加えて `tools/` のテストにも掛かる
- 製品のコードを import しないので、カバレッジの対象にならない

## 規則を変えるとき

- この文書と、`.dependency-cruiser.cjs`、`.oxlintrc.json`、`knip.json`、`src/architecture.medium.test.ts` を同じ PR で揃えて直す
- 検査の実行のされ方を変えるときは、`lefthook.yml`、`.github/workflows/ci.yml`、CLAUDE.md の確認コマンドも揃える
- 設定ファイルを変えたら、PR の「見てほしい点」に必ず書く
