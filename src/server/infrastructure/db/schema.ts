// テーブル定義。drizzle-kit が読んで、マイグレーションの SQL を作る。
// drizzle-kit が解決できない恐れがあるので、`@/` を import しない。
// 全列を NOT NULL にする。種別と状態に CHECK を、並び順に UNIQUE を付けない理由と、
// STRICT テーブルにしない理由は、docs/database.md の「列と制約の決まり」にある。

import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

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
});

export const acceptanceCriteria = sqliteTable(
  "acceptance_criteria",
  {
    id: text("id").primaryKey(),
    // 削除は今の範囲の外なので、親が消えようとしたら、子を黙って消さずにエラーで止める。
    workItemId: text("work_item_id")
      .notNull()
      .references(() => workItems.id, { onDelete: "restrict" }),
    text: text("text").notNull(),
    // 項目の中での順番。
    position: integer("position").notNull(),
  },
  (table) => [
    index("acceptance_criteria_work_item_id_position_idx").on(
      table.workItemId,
      table.position,
    ),
  ],
);
