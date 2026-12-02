// テーブル定義。drizzle-kit が読んで、マイグレーションの SQL を作る。
// drizzle-kit が解決できない恐れがあるので、`@/` を import しない。
// `deleted_at` を除き、全列を NOT NULL にする。
// 種別と状態に CHECK を、並び順に UNIQUE を付けない理由と、STRICT テーブルにしない理由は、
// docs/database.md の「列と制約の決まり」にある。

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const workItems = sqliteTable("work_items", {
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
});
