import { and, or, sql } from "drizzle-orm";

import type { OpenMatchSource } from "@/server/application/ports/open-match-source";
import { ALIVE_PRODUCT } from "@/server/infrastructure/db/alive-product";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  githubIssueLeftovers,
  githubIssues,
  products,
  workItems,
} from "@/server/infrastructure/db/schema";
import { matchesFilter } from "@/server/infrastructure/db/sqlite-work-filter";
import {
  ALIVE,
  UNFINISHED,
} from "@/server/infrastructure/db/sqlite-work-item-repository";

// 元の Issue が、完了した後も開いたまま残っているタスク。閉じたと読めたものと、残すと決めたものは除く。
const LEFT_OPEN = sql`${workItems.id} IN (
  SELECT ${githubIssues.workItemId} FROM ${githubIssues}
  JOIN ${githubIssueLeftovers} ON ${githubIssueLeftovers.githubNodeId} = ${githubIssues.githubNodeId}
  WHERE ${githubIssueLeftovers.closedSeenAt} IS NULL AND ${githubIssueLeftovers.keptAt} IS NULL
)`;

/**
 * SQLite から、タスクの一覧に並びうるタスクのうち、条件に当たるものを読む。
 *
 * @param db 開いた DB。
 */
export function createSqliteOpenMatchSource(db: AppDatabase): OpenMatchSource {
  return {
    listOpenMatchIds({ filter, now }) {
      return db
        .select({ id: workItems.id })
        .from(workItems)
        .leftJoin(products, ALIVE_PRODUCT)
        .where(
          and(ALIVE, or(UNFINISHED, LEFT_OPEN), matchesFilter(filter, now)),
        )
        .all()
        .map(({ id }) => id);
    },
  };
}
