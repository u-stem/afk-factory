import { asc, gt, isNull, lt, or } from "drizzle-orm";

import type { InternalErrorSurgeStore } from "@/server/application/ports/internal-error-surge-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { internalErrorSurges } from "@/server/infrastructure/db/schema";

/**
 * SQLite に保存する `InternalErrorSurgeStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 内部エラーの急増の記録の保存先。
 */
export function createSqliteInternalErrorSurgeStore(
  db: AppDatabase,
): InternalErrorSurgeStore {
  const columns = {
    startedAt: internalErrorSurges.startedAt,
    threshold: internalErrorSurges.threshold,
    endedAt: internalErrorSurges.endedAt,
  };
  return {
    open: () =>
      db
        .select(columns)
        .from(internalErrorSurges)
        .where(isNull(internalErrorSurges.endedAt))
        .get() ?? null,
    listSince: (at) =>
      db
        .select(columns)
        .from(internalErrorSurges)
        .where(
          or(
            isNull(internalErrorSurges.endedAt),
            gt(internalErrorSurges.endedAt, new Date(at)),
          ),
        )
        .orderBy(asc(internalErrorSurges.id))
        .all(),
    start({ startedAt, threshold }) {
      db.insert(internalErrorSurges).values({ startedAt, threshold }).run();
    },
    end(at) {
      db.update(internalErrorSurges)
        .set({ endedAt: at })
        .where(isNull(internalErrorSurges.endedAt))
        .run();
    },
    purgeBefore: (threshold) =>
      db
        .delete(internalErrorSurges)
        .where(lt(internalErrorSurges.endedAt, new Date(threshold)))
        .returning({ id: internalErrorSurges.id })
        .all().length,
  };
}
