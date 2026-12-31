import { eq } from "drizzle-orm";

import type { DesignOverviewRepository } from "@/server/application/ports/design-overview-repository";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runDesignOverviews } from "@/server/infrastructure/db/schema";
import { parseStoredOverview } from "@/server/infrastructure/design-overview-format";

/**
 * SQLite に保存する `DesignOverviewRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 設計の要点の保存先。
 */
export function createSqliteDesignOverviewRepository(
  db: AppDatabase,
): DesignOverviewRepository {
  return {
    record({ runId, overview, createdAt }) {
      const written = { overview: JSON.stringify(overview), createdAt };
      db.transaction((tx) => {
        const existing = tx
          .select({ overview: runDesignOverviews.overview })
          .from(runDesignOverviews)
          .where(eq(runDesignOverviews.runId, runId))
          .get();
        if (parseStoredOverview(existing?.overview ?? null) !== undefined) {
          throw new Error(`The run ${runId} already has a design overview`);
        }
        tx.insert(runDesignOverviews)
          .values({ runId, ...written })
          .onConflictDoUpdate({
            target: runDesignOverviews.runId,
            set: written,
          })
          .run();
      });
    },
  };
}
