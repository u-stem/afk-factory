import { and, desc, eq, isNull, max, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import type { FinishedWorkSource } from "@/server/application/ports/finished-work-source";
import { ALIVE_PRODUCT } from "@/server/infrastructure/db/alive-product";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  products,
  workItems,
  workItemSplitChildren,
} from "@/server/infrastructure/db/schema";
import { matchesFilter } from "@/server/infrastructure/db/sqlite-work-filter";
import {
  ALIVE,
  FINISHED,
} from "@/server/infrastructure/db/sqlite-work-item-repository";

/**
 * SQLite から、終わったタスクを仕事ごとに読む。
 *
 * @param db 開いた DB。
 */
export function createSqliteFinishedWorkSource(
  db: AppDatabase,
): FinishedWorkSource {
  return {
    listFinishedWorkIds({ limit, productId, filter, now }) {
      const parents = alias(workItems, "parents");
      const workId = sql<string>`coalesce(${parents.id}, ${workItems.id})`;
      const workNumber = sql`max(coalesce(${parents.number}, ${workItems.number}))`;
      return db
        .select({ id: workId })
        .from(workItems)
        .leftJoin(products, ALIVE_PRODUCT)
        .leftJoin(
          workItemSplitChildren,
          eq(workItemSplitChildren.childId, workItems.id),
        )
        .leftJoin(
          parents,
          and(
            eq(parents.id, workItemSplitChildren.parentId),
            isNull(parents.deletedAt),
            // どちらも未定(NULL)のときも、同じとみなす。
            sql`${parents.productId} IS ${workItems.productId}`,
          ),
        )
        .where(
          and(
            ALIVE,
            FINISHED,
            productId === undefined ? undefined : eq(products.id, productId),
            matchesFilter(filter, now),
          ),
        )
        .groupBy(workId)
        .orderBy(desc(max(workItems.finishedAt)), desc(workNumber))
        .limit(limit)
        .all()
        .map(({ id }) => id);
    },
  };
}
