# 層と依存の規則

この文書が、層の構成と依存の規則の SSOT である。

この文書に書くのは、次の5つだけである。

- 層の構成と、各層が置くもの
- 依存の向き
- サーバー、フロントエンド、共有、CLI の境界
- 規則を強制する道具
- 規則を変えるときの手順

次の事実は、この文書に書かない。
行き先は、[docs/README.md](../README.md) の「SSOT の一覧」で決める。

- 1つのファイルだけに関わる事実: そのコードの横のコメント
- 層の規則でないコードの書き方: [CLAUDE.md](../../CLAUDE.md) の「実装の方針」
- 入口の作り方: [entries.md](./entries.md)
- DB の設計と、DB に書き込む場所: [database.md](./database.md)
- 画面とフロントエンドの作り方: [frontend.md](./frontend.md)
- テストと、検査が確かめること: [testing.md](./testing.md)

「道具で強制する規則」は、次の5つが機械的に強制する。

- `.dependency-cruiser.cjs`
- `.oxlintrc.json`
- `knip.json`
- `knip.production.json`
- `src/architecture.medium.test.ts`

この文書と実装が食い違ったら、実装の側を直す。

## 全体

- サーバーは `src/server/` に、フロントエンドは `src/client/` に、CLI は `src/cli/` に置く
- フロントエンドと CLI が、同じ言葉で話すための純粋な部品は `src/shared/` に置く
- サーバーはクリーンアーキテクチャの4つの層に分ける
- フロントエンドは機能ごとに分ける（bulletproof-react と同じ形）
- CLI は、動いているサーバーの API を呼ぶ HTTP の client である
  - DB にもユースケースにも触れない
  - サーバーをサービスとして動かすコマンド（`afktory service`）は、この Mac のファイルと `launchctl` も操作する
    - 部品は `src/cli/service/` にあり、規則は、`src/cli/` のほかのファイルと同じである
    - サーバーの内側は、import しない
    - サーバーの決め方を写したものは、テストで、サーバーの値と突き合わせる
- サーバーは、CLI を、プロセスとして動かしてよい
  - 動かすのは、サーバーを動かしているチェックアウトの `bin/afktory` である
  - 動かす実装は、infrastructure に置く
  - CLI のコードは、import しない
  - CLI の出力の形を写したものは、CLI の出力を通すテストで、突き合わせる
  - 使い道と決まりは、[release.md](./release.md) の「新しい版の見張り」にある

## 道具で強制する規則

### サーバーの依存

依存は内側に向かってだけ許す。

| 場所                     | 置くもの                     | import してよい相手                                            | 外部パッケージ |
| ------------------------ | ---------------------------- | -------------------------------------------------------------- | -------------- |
| `server/domain/`         | エンティティ、値オブジェクト | `server/domain`                                                | 禁止           |
| `server/application/`    | ユースケース、ports          | `server/application`、`server/domain`                          | 禁止           |
| `server/infrastructure/` | ports の実装                 | `server/infrastructure`、`server/application`、`server/domain` | 許可           |
| `server/presentation/`   | HTTP と MCP の入口           | `server/presentation`、`server/application`、`server/domain`   | 許可           |
| `server/main.ts`         | 組み立ての起点               | サーバーの4つの層、`client/index.html`、`shared`               | 許可           |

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
| `client/app/`                                                               | アプリの根の部品、プロバイダー、ルーティング       | `client/app`、機能、共有、外部パッケージ         |
| `client/main.tsx`                                                           | 起点。描画するだけ                                 | `client/app`、`client/index.css`、外部パッケージ |
| `client/index.html`、`client/index.css`、`client/styles/`、`client/assets/` | HTML、CSS、それらが参照する画像などのファイル      | —                                                |
| `client/pwa/`                                                               | サービスワーカー、manifest、通知のアイコン         | —（どこからも import しない）                    |
| `client/diagram/`                                                           | 図を描く Web Worker                                | `client/diagram`、`client/lib/`、外部パッケージ  |

- 依存は「共有 → 機能 → app」の一方向にだけ許す
- 機能から別の機能は import しない
- 機能の中は `api/`、`components/`、`hooks/`、`lib/` のどれかに置く
- 例外として、`client/features/docs/` のページの一覧だけは、`docs/guide/` を import できる
  - 画面に出すガイドの本文を、画面のファイルに含めるため

### 共有の依存

| 場所          | 置くもの                                                  | import してよい相手                                                     |
| ------------- | --------------------------------------------------------- | ----------------------------------------------------------------------- |
| `src/shared/` | 画面と CLI が同じ言葉と書き方で話すための、純粋な関数と文 | `shared`、`hono` の型、`server/presentation` の型（`import type` だけ） |

- `shared` は、DOM、React、Bun の API、Node の組み込みを使わない
  - 値は引数で受け取り、時刻や時間帯も引数で受け取る
  - oxlint が `Bun`、`process`、`document` などの global を断る
  - dependency-cruiser が Node の組み込みと React の import を断る
  - dependency-cruiser は、`hono` の値の import も断る
    - `import type` だけを許す
- `shared` から、`client`、`cli`、`server`（`server/presentation` の型を除く）は import しない
- `client` と `cli` は、`shared` を import できる
  - 画面と CLI の両方が使う言葉は、`shared` に1つだけ持つ
    - それぞれに写さない
  - 片方だけが使うものは、置かない
    - 端末だけのものは `cli` に、DOM と React に触れるものは `client` に置く
- `server` の4つの層から、`shared` は import しない
  - サーバーの層は、画面や端末向けの言葉を持たない
  - `server/main.ts` だけは import でき、文を作る関数を層に渡す
    - 例: デバイスへの通知の文
      - 画面が閉じていても届くので、サーバーが文を作る
      - Mac の画面の通知と、同じ文にする
- API の応答の型は、`shared/` が Hono RPC の `AppType` から導く
  - `client/features/*/api` と `cli` は、そこから読み、同じ名前で導き直さない
  - その機能や端末だけが使う型は、それぞれに置く
    - 例: リクエストの本文、機能ごとの結果など

### CLI の依存

| 場所       | 置くもの                                                     | import してよい相手                                                               |
| ---------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `src/cli/` | CLI の引数の解釈、API の呼び出し、出力の整形、サービスの操作 | `cli`、`shared`、外部パッケージ、`server/presentation` の型（`import type` だけ） |

- `cli` から、`server` のほかの層と `client` は import しない
- `server` と `client` から、`cli` は import しない

### サーバーとフロントエンドの境界

- `server/presentation` の型を `import type` で参照できるのは、次の3つだけである
  - `client/features/<機能名>/api/`
  - `shared/`
  - `cli/`
- それ以外の、client から server への import は禁止する
- server から client への import は、`server/main.ts` が `client/index.html` を読み込む1か所だけ
- `client/pwa/` のファイルは、import しない
- `client/diagram/` のファイルは、`client/diagram/` の外から import しない
  - 図を描く道具が、画面のファイルに混ざるためである
  - サーバーは、入口のファイルのパスだけを知り、別のファイルに包んで配る

### 外部パッケージ

- 外部パッケージとは、次の2つを指す
  - `package.json` の `dependencies`
  - Bun・Node の組み込み（`bun`、`bun:*`、`node:*`）
- 本番のコードから、`devDependencies` と、解決できない import は使わない

### ファイルの置き場所

- `src/` のファイルは、上の表のどこかに置く
- 表にない場所のファイルは、import されていれば dependency-cruiser が、どこからも使われていなければ knip が検出する

### import とテスト

- `../` で始まるパスは書かない
- 親や別のディレクトリのファイルは `@/` で import する
- 本番のコードから、テストファイル（`*.test.*`）と、テストだけが使う補助（`*.test-support.*`）を import しない
  - 補助とは、偽のサーバーや偽の `document` のように、テストだけが使うコードである
  - 名前に `.test-support` を付けると、dependency-cruiser が本番のコードからの import を断る
- テストファイル自身と補助には、依存の向きと global の規則を掛けない
- テストファイルが import するファイルには、置き場所の規則が掛かる

### 規則の抜け道をふさぐ規則

- dependency-cruiser には、コードの中で規則を外す仕組みがない
- oxlint の上の規則は、抑止コメントで外さない
- lint の設定はリポジトリ直下の `.oxlintrc.json` だけに置く
- 入れ子の設定や `.eslintignore` は置かない

## 設計の指針

道具では強制しない。
レビューと規約で守る。

### サーバー

- ユースケースは1ファイルに1つ置く
- ports は `application/ports/` に置く
  - 例は `WorkItemRepository`、`Clock`
- ports は、ユースケースが必要とする形で application が決める
  - infrastructure はそれに従う
- infrastructure には、テーブル定義と、外の道具を使う実装を置く
  - 例: `bun:sqlite`、`Bun.spawn` で動かす `claude`、`gh`、`git`
- presentation は、入力を `zod` で検証し、ユースケースを呼び、レスポンスに変換する
- presentation は、ユースケースを `server/main.ts` から受け取る
  - 入口の作り方と、どの操作をどの入口に出すかは、[entries.md](./entries.md) にある
- `import.meta` を通した読み込みや環境変数の参照も、内側の層では使わない
  - 例: `import.meta.require`、`import.meta.env` など

### フロントエンド

- 判断を含む純粋な関数は、機能の `lib/` に置く

### 共通

- `Math.random()` など、実行のたびに変わる値は、内側の層では引数で受け取る
- 抑止コメントを複数行のブロックコメントで書かない
  - 構造のテストは1行目しか見ない

## 強制の仕組み

| 道具                              | 検査すること                                                                                                                                                                                 |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| dependency-cruiser                | 依存の向き、機能をまたぐ import、境界、`shared` が純粋なこと、`cli` が `server` の内側と `client` に触れないこと、外部パッケージ、テストファイルの import、表にない場所のファイルへの import |
| oxlint                            | サーバーの内側の層と `shared` での global の使用、`../` で始まる import                                                                                                                      |
| knip                              | 製品のどこからも使われていないファイル                                                                                                                                                       |
| `src/architecture.medium.test.ts` | oxlint の規則を外す抑止コメント、リポジトリ直下以外の lint の設定ファイル、テストファイルのサイズの表示、small のテストでの入出力                                                            |

knip は、`src/client/components/ui/` の部品も、どこからも import されなければ断る。

- 使っている部品の中の、使っていない export と型は、断らない
  - 理由: 消すと、shadcn/ui から入れ直すときに、差分が増えるため

### 構造のテスト（`src/architecture.medium.test.ts`）

- 構造を検査するテストであり、機能の振る舞いのテストではない
- `src/` 全体が対象なので、`src/` の直下に置く
  - テストを対象の隣に置く決まり（CLAUDE.md の「テスト」）の例外である

## 規則を変えるとき

- この文書と、次の5つを同じ PR で揃えて直す
  - `.dependency-cruiser.cjs`
  - `.oxlintrc.json`
  - `knip.json`
  - `knip.production.json`
  - `src/architecture.medium.test.ts`
- 検査の実行のされ方を変えるときは、`lefthook.yml`、`.github/workflows/ci.yml`、CLAUDE.md の確認コマンドも揃える
- 設定ファイルを変えたら、PR の「影響の範囲」に必ず書く
  - ファクトリーの PR では、「起こりうること」に書く
  - 折りたたみの外に書き、検査を弱める変更に、読む人が気づけるようにするため
