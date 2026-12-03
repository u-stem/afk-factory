// テーブル定義。drizzle-kit が読んで、マイグレーションの SQL を作る。
// drizzle-kit が解決できない恐れがあるので、`@/` を import しない。
// `deleted_at`、`work_items.product_id`、`work_items.repository` を除き、全列を NOT NULL にする。
// 種別と状態に CHECK を、並び順に UNIQUE を付けない理由と、STRICT テーブルにしない理由は、
// docs/database.md の「列と制約の決まり」にある。

import { isNull, sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const workItems = sqliteTable(
  "work_items",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    kind: text("kind").notNull(),
    // ないときは空文字を入れる。
    description: text("description").notNull(),
    position: integer("position").notNull(),
    status: text("status").notNull(),
    // UTC のミリ秒。DB の既定値は付けない。時刻の正本は Clock の ports である。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    // 項目自身の値を最後に変えた時刻。UTC のミリ秒。DB の既定値は付けない。
    // 並び順の変更では変えない。並べ替えは全件の振り直しで、全件の更新日時が並べ替えの時刻になるため。
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    // 削除の印を付けた時刻。UTC のミリ秒。NULL なら生きている項目。DB の既定値は付けない。
    // 削除から 30 日を過ぎた行は、サーバーが完全に消す(docs/database.md の「削除」)。
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    // 属するプロダクト。NULL なら未定で、正式な状態として扱う。
    // 消したプロダクトの ID も残す(生の値)。プロダクトを戻したときに、作業項目も戻るようにするため。
    // ON DELETE の動作は付けない(docs/database.md の「列と制約の決まり」)。
    productId: text("product_id").references(() => products.id),
    // 作った順の通し番号。1 から振り、消した項目の番号を再び使わない(`counters` を参照)。
    number: integer("number").notNull(),
    // 利用者が選んだリポジトリの正式な表記(owner/name)。NULL なら選んでいない。
    // ID ではなく表記で持つ。リポジトリは外すと行を消し、元に戻すと新しい ID で登録し直すため。
    // 表記で持てば、外して元に戻したときに、選んだリポジトリも戻る。
    repository: text("repository"),
  },
  (table) => [
    uniqueIndex("work_items_number_unique").on(table.number),
    // 外部キーの子の列に索引を置く。プロダクトを完全に消すときの外部キーの確かめと、
    // 属する作業項目の件数の読み出しが、表を総なめにしないため。
    index("work_items_product_id_idx").on(table.productId),
  ],
);

export const products = sqliteTable(
  "products",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    // UTC のミリ秒。DB の既定値は付けない。時刻の正本は Clock の ports である。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    // 名前を最後に変えた時刻。UTC のミリ秒。リポジトリの増減では変えない。
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    // 削除の印を付けた時刻。UTC のミリ秒。NULL なら生きているプロダクト。
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    // 名前は、生きている行の中でだけ一意にする。消したプロダクトと同じ名前を、新しく付けられるようにするため。
    // where に値を埋め込まない。drizzle-kit は SQL の文だけを取り、埋め込んだ値を捨てるため。
    uniqueIndex("products_alive_name_unique")
      .on(table.name)
      .where(isNull(table.deletedAt)),
  ],
);

export const repositories = sqliteTable(
  "repositories",
  {
    id: text("id").primaryKey(),
    // ON DELETE の動作は付けない(docs/database.md の「列と制約の決まり」)。
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    // GitHub が返した正式な owner/name。
    fullName: text("full_name").notNull(),
    // 登録した時刻。UTC のミリ秒。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // 正式な表記で持つので、入力の大文字小文字の違いも同じ値になる。
    unique("repositories_product_full_name_unique").on(
      table.productId,
      table.fullName,
    ),
  ],
);

export const githubOwners = sqliteTable(
  "github_owners",
  {
    id: text("id").primaryKey(),
    // GitHub のユーザー名か組織名。入力の前後の空白を除いた表記で持つ。
    name: text("name").notNull(),
    // 登録した時刻。UTC のミリ秒。一覧はこの順に並ぶ。
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    // GitHub の名前は大文字小文字を区別しないので、区別せずに一意にする。
    // 名前は英数字とハイフンだけなので、ASCII だけを変える SQLite の lower() で足りる。
    uniqueIndex("github_owners_name_unique").on(sql`lower(${table.name})`),
  ],
);

// 振った値を覚えておくテーブル。名前ごとに、最後に振った値を1行で持つ。
// 行の最大 + 1 で振ると、一番大きい値の行を完全に消した後に、同じ値を再び振ってしまうため。
export const counters = sqliteTable("counters", {
  name: text("name").primaryKey(),
  lastValue: integer("last_value").notNull(),
});
