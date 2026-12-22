import { asc, min } from "drizzle-orm";

import type { ModelReviewStore } from "@/server/application/ports/model-review-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { reviewedModels, runLaunches } from "@/server/infrastructure/db/schema";
import { storedUsedModelsOf } from "@/server/infrastructure/db/sqlite-run-launch-repository";
import { insertWorkItem } from "@/server/infrastructure/db/sqlite-work-item-repository";

/**
 * SQLite に保存する `ModelReviewStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 指示の見直しを知らせたモデルの名前の保存先。
 */
export function createSqliteModelReviewStore(
  db: AppDatabase,
): ModelReviewStore {
  return {
    listLaunchModels() {
      return db
        .select({
          requestedModel: runLaunches.requestedModel,
          model: runLaunches.model,
          usedModels: runLaunches.usedModels,
        })
        .from(runLaunches)
        .groupBy(
          runLaunches.requestedModel,
          runLaunches.model,
          runLaunches.usedModels,
        )
        .orderBy(asc(min(runLaunches.id)))
        .all()
        .map((row) => ({
          requestedModel: row.requestedModel,
          model: row.model,
          usedModels: storedUsedModelsOf(row.usedModels),
        }));
    },

    listReviewed() {
      return db
        .select({ model: reviewedModels.model })
        .from(reviewedModels)
        .all()
        .map((row) => row.model);
    },

    add({ item, model }) {
      // 名前と作業項目は、1つのトランザクションで書く。名前だけが残ると、知らせないまま、知らせ済みになるため。
      // IMMEDIATE で始める理由は、sqlite-work-item-repository.ts の `move` と同じ。
      return db.transaction(
        (tx) => {
          const recorded = tx
            .insert(reviewedModels)
            .values({ model, recordedAt: item.createdAt })
            .onConflictDoNothing()
            .returning({ model: reviewedModels.model })
            .all();
          if (recorded.length === 0) return false;
          insertWorkItem(tx, item);
          return true;
        },
        { behavior: "immediate" },
      );
    },
  };
}
