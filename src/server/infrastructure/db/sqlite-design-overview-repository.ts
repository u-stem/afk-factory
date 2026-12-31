import type { DesignOverviewRepository } from "@/server/application/ports/design-overview-repository";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runDesignOverviews } from "@/server/infrastructure/db/schema";

/**
 * SQLite に保存する `DesignOverviewRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 設計の図解の保存先。
 */
export function createSqliteDesignOverviewRepository(
  db: AppDatabase,
): DesignOverviewRepository {
  return {
    record({ runId, overview, createdAt }) {
      const added = db
        .insert(runDesignOverviews)
        .values({ runId, overview: JSON.stringify(overview), createdAt })
        .onConflictDoNothing()
        .returning({ runId: runDesignOverviews.runId })
        .all();
      if (added.length === 0) {
        throw new Error(`The run ${runId} already has a design overview`);
      }
    },
  };
}
