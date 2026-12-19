import { eq } from "drizzle-orm";

import type { UpdateStarts } from "@/server/application/ports/update-starts";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { lastUpdateStart } from "@/server/infrastructure/db/schema";

// 行の `id`。1行だけを持つので、常にこの値にする。
const START_ID = 1;

/**
 * SQLite に保存する `UpdateStarts` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 更新を始めた版の保存先。
 */
export function createSqliteUpdateStarts(db: AppDatabase): UpdateStarts {
  return {
    lastTag: () =>
      db
        .select({ tag: lastUpdateStart.tag })
        .from(lastUpdateStart)
        .where(eq(lastUpdateStart.id, START_ID))
        .get()?.tag ?? null,
    remember: (tag) => {
      db.insert(lastUpdateStart)
        .values({ id: START_ID, tag })
        .onConflictDoUpdate({ target: lastUpdateStart.id, set: { tag } })
        .run();
    },
  };
}
