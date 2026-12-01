import { asc, count, eq, sql } from "drizzle-orm";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { Result } from "@/server/domain/validation";
import {
  restoreWorkItem,
  restoreWorkItemSummary,
} from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  acceptanceCriteria,
  workItems,
} from "@/server/infrastructure/db/schema";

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
      db.transaction(
        (tx) => {
          tx.insert(workItems)
            .values({
              id: item.id,
              title: item.title,
              kind: item.kind,
              description: item.description,
              position: NEXT_POSITION,
              status: item.status,
              createdAt: item.createdAt,
            })
            .run();
          // 空の配列は drizzle の insert が受け付けない。
          if (item.acceptanceCriteria.length === 0) return;
          tx.insert(acceptanceCriteria)
            .values(
              item.acceptanceCriteria.map((criterion) => ({
                id: criterion.id,
                workItemId: item.id,
                text: criterion.text,
                position: criterion.position,
              })),
            )
            .run();
        },
        { behavior: "immediate" },
      );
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
          acceptanceCriterionCount: count(acceptanceCriteria.id),
        })
        .from(workItems)
        .leftJoin(
          acceptanceCriteria,
          eq(acceptanceCriteria.workItemId, workItems.id),
        )
        .groupBy(workItems.id)
        .orderBy(asc(workItems.position), asc(workItems.id))
        .all()
        .map((row) => unwrap(restoreWorkItemSummary(row), row.id));
    },

    findById(id) {
      // 項目と受け入れ条件を、1つの読み取りトランザクションで読む。
      // 間に書き込みが入っても、同じ時点の内容を返すため。
      return db.transaction(
        (tx) => {
          const row = tx
            .select()
            .from(workItems)
            .where(eq(workItems.id, id))
            .get();
          if (row === undefined) return undefined;
          const criteria = tx
            .select({
              id: acceptanceCriteria.id,
              text: acceptanceCriteria.text,
              position: acceptanceCriteria.position,
            })
            .from(acceptanceCriteria)
            .where(eq(acceptanceCriteria.workItemId, id))
            .orderBy(
              asc(acceptanceCriteria.position),
              asc(acceptanceCriteria.id),
            )
            .all();
          return unwrap(
            restoreWorkItem({ ...row, acceptanceCriteria: criteria }),
            id,
          );
        },
        { behavior: "deferred" },
      );
    },
  };
}
