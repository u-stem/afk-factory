# アーキテクチャの規則

日本語 | [English](./architecture.en.md)

この文書が、構成と依存の規則の正本である。

`.dependency-cruiser.cjs`、`.oxlintrc.json`、`src/architecture.test.ts` は、この規則を機械的に強制する実装である。
この文書と実装が食い違ったら、実装の側を直す。

## 全体

- サーバーは `src/server/` に、フロントエンドは `src/client/` に置く
- サーバーはクリーンアーキテクチャの4つの層に分ける
- フロントエンドは機能ごとに分ける（bulletproof-react と同じ形）

## サーバー

依存は内側に向かってだけ許す。

| 場所                     | 置くもの                     | import してよい相手                                            | 外部パッケージ |
| ------------------------ | ---------------------------- | -------------------------------------------------------------- | -------------- |
| `server/domain/`         | エンティティ、値オブジェクト | `server/domain`                                                | 禁止           |
| `server/application/`    | ユースケース、ports          | `server/application`、`server/domain`                          | 禁止           |
| `server/infrastructure/` | ports の実装                 | `server/infrastructure`、`server/application`、`server/domain` | 許可           |
| `server/presentation/`   | HTTP の入口                  | `server/presentation`、`server/application`、`server/domain`   | 許可           |
| `server/main.ts`         | 組み立ての起点               | サーバーの4つの層、`client/index.html`                         | 許可           |

- 外部パッケージには、Bun（`bun`、`bun:*`）と `node:*` も含む
- ユースケースは1ファイルに1つ置く
- ports は `application/ports/` に置く。例は `JobRepository`、`Clock`
- ports は、ユースケースが必要とする形で application が決める。infrastructure はそれに従う
- infrastructure には、`bun:sqlite`、エージェント SDK、`Bun.spawn` などを使う実装を置く
- presentation は、入力を `zod` で検証し、ユースケースを呼び、レスポンスに変換する
- presentation は infrastructure を直接使わない。ユースケースは `main.ts` から受け取る

### 禁止する global

import を通さない入出力も、`server/domain` と `server/application` では禁止する。

- 禁止する global: `Bun`、`fetch`、`process`、`Date`、`globalThis`、`self`、`window`、`require`
- 入出力はユースケースから ports を通して行う
- 時刻は、引数か `Clock` などの ports で受け取る
- `Date` を型として使うことは禁止しない

## フロントエンド

| 場所                                                 | 置くもの                                     | import してよい相手                              |
| ---------------------------------------------------- | -------------------------------------------- | ------------------------------------------------ |
| `client/components/`、`client/hooks/`、`client/lib/` | 機能をまたいで使う部品、フック、関数（共有） | 共有、外部パッケージ                             |
| `client/features/<機能名>/`                          | 1つの機能の API 呼び出し、部品、フック       | 同じ機能、共有、外部パッケージ                   |
| `client/app/`                                        | `App.tsx`、プロバイダー、ルーティング        | `client/app`、機能、共有、外部パッケージ         |
| `client/main.tsx`                                    | 起点。描画するだけ                           | `client/app`、`client/index.css`、外部パッケージ |

- 依存は「共有 → 機能 → app」の一方向にだけ許す
- 機能から別の機能は import しない
- 機能の中は `api/`、`components/`、`hooks/` に分ける
- shadcn/ui の部品は `client/components/ui/` に、`cn` は `client/lib/utils.ts` に置く
- `index.html` と `index.css` は `src/client/` の直下に置く

## サーバーとフロントエンドの境界

- API の型は Hono RPC で共有する
- `client/features/<機能名>/api/` だけが、`server/presentation` の型を `import type` で参照できる
- それ以外の、client から server への import は禁止する
- server から client への import は、`server/main.ts` が `client/index.html` を読み込む1か所だけ
- 自分のサーバーの応答なので、client では応答を `zod` で検証しない

## import の書き方

- ディレクトリをまたぐ import は `@/` で書く。`../` で始まるパスは書かない
- 本番のコードから、テストファイル（`*.test.*`）を import しない

## テスト

- テストファイル（`*.test.ts`、`*.test.tsx` など）には、上の依存の規則を掛けない
- テストは、対象のファイルの隣に置く

## 強制の仕組み

| 道具                       | 検査すること                                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| dependency-cruiser         | 上の表の依存の向き、機能をまたぐ import、サーバーとフロントエンドの境界、テストファイルの import、表にない場所のファイルへの import |
| oxlint                     | サーバーの内側の層での global の使用、`../` で始まる import                                                                         |
| knip                       | どこからも使われていないファイル（表にない場所に置かれ、どこからも import されないファイルを含む）                                  |
| `src/architecture.test.ts` | oxlint の上の規則を外す抑止コメント、リポジトリ直下以外の lint の設定ファイル                                                       |

- dependency-cruiser には、コードの中で規則を外す仕組みがない
- oxlint の上の規則は、抑止コメントで外さない
- lint の設定はリポジトリ直下の `.oxlintrc.json` だけに置く。入れ子の設定や `.eslintignore` は置かない

### 配置のテスト（`src/architecture.test.ts`）

- 構造を検査するテストであり、機能の振る舞いのテストではない
- `src/` 全体が対象なので、`src/` の直下に置く。テストを対象の隣に置く規則の例外である
- 製品のコードを import しないので、カバレッジの対象にならない

## 規則を変えるとき

- この文書と、`.dependency-cruiser.cjs`、`.oxlintrc.json`、`src/architecture.test.ts` を同じ PR で揃えて直す
- 設定ファイルを変えたら、PR の「見てほしい点」に必ず書く

## 強制できないこと

次のものは、道具では止められない。規約として守る。

- `import.meta.require` による読み込み
- 複数行のブロックコメントで、先頭に別のルールを書いた抑止コメント
- `performance.now()`、`crypto.randomUUID()`、`Math.random()` などの、実行のたびに変わる値の取得
