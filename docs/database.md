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
