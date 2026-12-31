import { and, asc, eq } from "drizzle-orm";

import type { ItemOverviewRepository } from "@/server/application/ports/item-overview-repository";
import { isWorkItemKind, isWorkItemSource } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  workItemOverviews,
  workItems,
} from "@/server/infrastructure/db/schema";
import {
  ALIVE,
  UNFINISHED,
} from "@/server/infrastructure/db/sqlite-work-item-repository";
import { parseStoredItemOverview } from "@/server/infrastructure/item-overview-format";

function digestOf(description: string): string {
  return new Bun.CryptoHasher("sha256").update(description).digest("hex");
}

/**
 * SQLite に保存する `ItemOverviewRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns タスクの説明の図解の保存先。
 */
export function createSqliteItemOverviewRepository(
  db: AppDatabase,
): ItemOverviewRepository {
  return {
    find({ id, description }) {
      const row = db
        .select({ overview: workItemOverviews.overview })
        .from(workItemOverviews)
        .where(
          and(
            eq(workItemOverviews.workItemId, id),
            eq(workItemOverviews.descriptionDigest, digestOf(description)),
          ),
        )
        .get();
      return row === undefined ? null : parseStoredItemOverview(row.overview);
    },

    listUndrawn() {
      return db
        .select({
          id: workItems.id,
          kind: workItems.kind,
          source: workItems.source,
          title: workItems.title,
          description: workItems.description,
          drawnFrom: workItemOverviews.descriptionDigest,
        })
        .from(workItems)
        .leftJoin(
          workItemOverviews,
          eq(workItemOverviews.workItemId, workItems.id),
        )
        .where(and(ALIVE, UNFINISHED))
        .orderBy(asc(workItems.position), asc(workItems.id))
        .all()
        .filter((row) => row.drawnFrom !== digestOf(row.description))
        .map(({ drawnFrom: _drawnFrom, kind, source, ...item }) => {
          if (!isWorkItemKind(kind) || !isWorkItemSource(source)) {
            throw new Error(
              `The work item ${item.id} has an unknown kind or source`,
            );
          }
          return { ...item, kind, source };
        });
    },

    record({ id, description }, overview, createdAt) {
      const current = db
        .select({ description: workItems.description })
        .from(workItems)
        .where(eq(workItems.id, id))
        .get();
      if (current?.description !== description) return;
      const values = {
        descriptionDigest: digestOf(description),
        overview: JSON.stringify(overview),
        createdAt,
      };
      db.insert(workItemOverviews)
        .values({ workItemId: id, ...values })
        .onConflictDoUpdate({
          target: workItemOverviews.workItemId,
          set: values,
        })
        .run();
    },
  };
}
