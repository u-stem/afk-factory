# DB の設計

日本語 | [English](./database.en.md)

この文書が、DB の設計の正本である。

ファイルの置き場所と層の規則は `docs/architecture.md` にある。

## テーブル

### work_items

| 列            | 型      | 意味                                                   |
| ------------- | ------- | ------------------------------------------------------ |
| `id`          | text    | 主キー。NOT NULL                                       |
| `title`       | text    | タイトル。NOT NULL                                     |
| `kind`        | text    | 種別。NOT NULL                                         |
| `description` | text    | 説明。NOT NULL。ないときは空文字を入れる               |
| `position`    | integer | 並び順。NOT NULL                                       |
| `status`      | text    | 状態。NOT NULL                                         |
| `created_at`  | integer | 作成した時刻。NOT NULL。UTC のミリ秒（`timestamp_ms`） |

### acceptance_criteria

| 列             | 型      | 意味                                                             |
| -------------- | ------- | ---------------------------------------------------------------- |
| `id`           | text    | 主キー。NOT NULL                                                 |
| `work_item_id` | text    | 親の `work_items.id`。NOT NULL。外部キー（`ON DELETE RESTRICT`） |
| `text`         | text    | 受け入れ基準の本文。NOT NULL                                     |
| `position`     | integer | 項目の中での順番。NOT NULL                                       |

- `(work_item_id, position)` に索引を付ける（`acceptance_criteria_work_item_id_position_idx`）

## 列と制約の決まり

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

## マイグレーション

- `bun run db:generate` で作り、生成物をそのままコミットする
- 生成物は `bun fmt` の対象から外している（`bunfig.toml`）
- マイグレーションは前進だけにする。戻すときは、退避した DB から復元する

## DB を開く手順

`openDatabase` は、次の順に行う。

- ファイルの DB なら、置き場所のフォルダを権限 0700 で作る
- ファイルの DB なら、ファイルの権限を 0600 にする
- WAL を有効にする
- `busy_timeout` を 5000 ミリ秒にする
- `synchronous` を `NORMAL` にする
- ファイルが前からあり、未適用のマイグレーションがあるときは、当てる前に退避する
  - 退避先は、DB のファイルと同じフォルダの `backups/` である
  - `VACUUM INTO` で書き出す。WAL では、`.db` のファイルを写すだけでは中身が欠けるため
  - 退避したファイルの権限は 0600 にする
  - 新しく作るファイルと `:memory:` は退避しない
- マイグレーションを当てる間は、`foreign_keys` を切る
  - テーブルの作り直しで、子の行が消えないようにするため
  - `PRAGMA foreign_keys` は、migrator のトランザクションの中では効かない。そのため、`migrate` の前に切る
- マイグレーションの後に `PRAGMA foreign_key_check` を実行する
  - 行が返ったら、失敗にする
- `foreign_keys` を入れる
- 適用済みの件数と、journal の件数を比べる
  - 古い日付のマイグレーションが後からマージされると、migrator は黙って飛ばすため
  - コードより先に進んだ開発用の DB も、ここで見つかる
  - 件数が違ったら、失敗にする
- どこかで失敗したら、接続を閉じて例外を投げる
  - サーバーは、待ち受けを始めずに終わる
