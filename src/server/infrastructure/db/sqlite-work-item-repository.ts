import { asc, eq, sql } from "drizzle-orm";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { Result } from "@/server/domain/validation";
import {
  restoreWorkItem,
  restoreWorkItemSummary,
} from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { workItems } from "@/server/infrastructure/db/schema";

// 新しい項目を末尾に置く。空の表では 0 になる。
// INSERT の文の中で読むので、読んでから書くまでの間に、他の書き込みは入らない。
const NEXT_POSITION = sql<number>`(SELECT COALESCE(MAX(${workItems.position}), -1) + 1 FROM ${workItems})`;

// 不正な値の行を黙って飛ばさず、行の ID を付けて止める。API は 500 を返す。
function unwrap<T>(result: Result<T>, id: string): T {
  if (result.ok) return result.value;
  const reasons = result.errors
    .map((error) => `${error.field} ${error.code}`)
    .join(", ");
  throw new Error(`Invalid work item row ${id}: ${reasons}`);
}

// 詳細で読む列。`deleted_at` を作業項目の値に混ぜないよう、名指しで読む。
const ITEM_COLUMNS = {
  id: workItems.id,
  title: workItems.title,
  kind: workItems.kind,
  description: workItems.description,
  position: workItems.position,
  status: workItems.status,
  createdAt: workItems.createdAt,
  updatedAt: workItems.updatedAt,
};

/**
 * SQLite に保存する `WorkItemRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 作業項目の保存先。
 */
export function createSqliteWorkItemRepository(
  db: AppDatabase,
): WorkItemRepository {
  return {
    add(item) {
      db.insert(workItems)
        .values({
          id: item.id,
          title: item.title,
          kind: item.kind,
          description: item.description,
          position: NEXT_POSITION,
          status: item.status,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
        })
        .run();
    },

    list() {
      return db
        .select({
          id: workItems.id,
          title: workItems.title,
          kind: workItems.kind,
          position: workItems.position,
          status: workItems.status,
          createdAt: workItems.createdAt,
        })
        .from(workItems)
        .orderBy(asc(workItems.position), asc(workItems.id))
        .all()
        .map((row) => unwrap(restoreWorkItemSummary(row), row.id));
    },

    findById(id) {
      const row = db
        .select(ITEM_COLUMNS)
        .from(workItems)
        .where(eq(workItems.id, id))
        .get();
      return row === undefined ? undefined : unwrap(restoreWorkItem(row), id);
    },

    update(id, values) {
      db.update(workItems)
        .set({
          title: values.title,
          kind: values.kind,
          description: values.description,
          updatedAt: values.updatedAt,
        })
        .where(eq(workItems.id, id))
        .run();
    },
  };
}
