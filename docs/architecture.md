# アーキテクチャの規則

日本語 | [English](./architecture.en.md)

この文書が、層の構成と依存の規則の正本である。

`.oxlintrc.json` と `src/architecture.test.ts` は、この規則を機械的に強制する実装である。
この文書と実装が食い違ったら、実装の側を直す。

## 層

依存は内側に向かってだけ許す。

サーバーは `src/server/`、フロントエンドは `src/client/` に置く。
どちらも同じ4つの層に分ける。

| 場所                     | 置くもの                          | import してよい層                     | 外部パッケージ |
| ------------------------ | --------------------------------- | ------------------------------------- | -------------- |
| `server/domain/`         | エンティティ、値オブジェクト      | なし                                  | 禁止           |
| `server/application/`    | ユースケース、ports               | `server/domain`                       | 禁止           |
| `server/infrastructure/` | ports の実装                      | `server/application`、`server/domain` | 許可           |
| `server/presentation/`   | HTTP の入口                       | `server/application`、`server/domain` | 許可           |
| `server/main.ts`         | 組み立ての起点                    | すべて                                | 許可           |
| `client/domain/`         | 画面側のモデル、純粋なロジック    | なし                                  | 禁止           |
| `client/application/`    | ports を使うフック、ports         | `client/domain`                       | `react` だけ   |
| `client/infrastructure/` | ports の実装                      | `client/application`、`client/domain` | 許可           |
| `client/presentation/`   | コンポーネント、ページ、UI フック | `client/application`、`client/domain` | 許可           |
| `client/main.tsx`        | 組み立ての起点                    | すべて                                | 許可           |

- 「なし」は、同じ層の中のファイルだけを import できるという意味である
- 外部パッケージには、Bun（`bun`、`bun:*`）と `node:*` も含む
- サーバーとフロントエンドをまたぐ import の例外は、「サーバーとフロントエンドの境界」に書く

### サーバー

- ユースケースは1ファイルに1つ置く
- ports は `application/ports/` に置く。例は `JobRepository`、`Clock`
- ports は、ユースケースが必要とする形で application が決める。infrastructure はそれに従う
- infrastructure には、`bun:sqlite`、エージェント SDK、`Bun.spawn` などを使う実装を置く
- presentation は、入力を `zod` で検証し、ユースケースを呼び、レスポンスに変換する
- presentation は infrastructure を直接使わない。ユースケースは `main.ts` から受け取る

### フロントエンド

- application には、ports を通してデータを扱うフックを置く
- 画面の見た目だけに関わるフックは presentation に置く
- ports は `application/ports/` に置く。例は `JobsApi`
- infrastructure は ports を実装し、`fetch` でサーバーの API を呼ぶ
- `main.tsx` は、infrastructure の実装を React Context で application に渡し、描画する
- shadcn/ui の部品は `presentation/components/ui/` に、`cn` は `presentation/lib/utils.ts` に置く
- `index.html` と `index.css` は `src/client/` の直下に置く。`index.css` は `main.tsx` で読み込む
- `client/application` で `react` 以外の外部パッケージが必要になったら、運用者が判断する

### サーバーとフロントエンドの境界

- API の型は Hono RPC で共有する
- `client/infrastructure` だけが、`server/presentation` の型を `import type` で参照できる
- それ以外の、client から server への import は禁止する
- server から client への import は禁止する
- 例外は、`server/main.ts` が `@/client/index.html` を読み込む HTML import の1か所だけ
- 自分のサーバーの応答なので、client では応答を `zod` で検証しない

## 禁止する global

import を通さない入出力も、内側の層では禁止する。

| 場所                                                   | 禁止する global                                                              |
| ------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `server/domain`、`server/application`、`client/domain` | `Bun`、`fetch`、`process`、`Date`、`globalThis`、`self`、`window`、`require` |
| `client/application`                                   | `fetch`、`globalThis`、`self`、`window`                                      |

- 時刻は、引数か `Clock` などの ports で受け取る
- `Date` を型として使うことは禁止しない

## import の書き方

- ディレクトリをまたぐ import は `@/` で書く
- `..` を含むパスは書かない。`@/` で始まるパスの中でも同じ
- 本番のコードから、テストファイル（`*.test.*`）を import しない

## テスト

- テストファイル（`*.test.ts`、`*.test.tsx`）には、層の制限を掛けない
- 起点の隣にもテストを置ける（`server/main.test.ts`、`client/main.test.tsx`）

## 強制の仕組み

### oxlint

- 層ごとの規則は、`.oxlintrc.json` の `overrides` にある
- lint の設定はリポジトリ直下の `.oxlintrc.json` だけに置く。入れ子の設定や `.eslintignore` は置かない
- 層の規則は、抑止コメントで外さない

### 配置のテスト（`src/architecture.test.ts`）

- 構造を検査するテストであり、機能の振る舞いのテストではない
- `src/` 全体が対象なので、`src/` の直下に置く。テストを対象の隣に置く規則の例外である
- 製品のコードを import しないので、カバレッジの対象にならない

検査すること:

- `src/` 配下のソースファイルが、すべて上の表の場所にある
- 層の規則を外す抑止コメントがない
- lint の設定ファイルが、リポジトリ直下の `.oxlintrc.json` だけである

## 規則を変えるとき

- この文書、`.oxlintrc.json`、`src/architecture.test.ts` を同じ PR で揃えて直す
- `.oxlintrc.json` を変えたら、PR の「見てほしい点」に必ず書く
- 層や置き場所を増やすときは、配置のテストの既知の場所にも足す

## 強制できないこと

次のものは lint とテストでは止められない。規約として守る。

- `import.meta.require` による読み込み
- 複数行のブロックコメントで、先頭に別のルールを書いた抑止コメント
- `performance.now()`、`crypto.randomUUID()`、`Math.random()` などの、実行のたびに変わる値の取得
