import { and } from "drizzle-orm";

import type { UnfinishedMatchSource } from "@/server/application/ports/unfinished-match-source";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { products, workItems } from "@/server/infrastructure/db/schema";
import { matchesFilter } from "@/server/infrastructure/db/sqlite-work-filter";
import {
  ALIVE,
  ALIVE_PRODUCT,
  UNFINISHED,
} from "@/server/infrastructure/db/sqlite-work-item-repository";

/**
 * SQLite から、終わっていないタスクのうち、条件に当たるものを読む。
 *
 * @param db 開いた DB。
 */
export function createSqliteUnfinishedMatchSource(
  db: AppDatabase,
): UnfinishedMatchSource {
  return {
    listUnfinishedMatchIds({ filter, now }) {
      return db
        .select({ id: workItems.id })
        .from(workItems)
        .leftJoin(products, ALIVE_PRODUCT)
        .where(and(ALIVE, UNFINISHED, matchesFilter(filter, now)))
        .all()
        .map(({ id }) => id);
    },
  };
}
