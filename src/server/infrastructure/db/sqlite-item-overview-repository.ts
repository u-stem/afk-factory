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

function digestOf(item: {
  readonly title: string;
  readonly description: string;
}): string {
  return new Bun.CryptoHasher("sha256")
    .update(JSON.stringify([item.title, item.description]))
    .digest("hex");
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
    find({ id, ...text }) {
      const row = db
        .select({ overview: workItemOverviews.overview })
        .from(workItemOverviews)
        .where(
          and(
            eq(workItemOverviews.workItemId, id),
            eq(workItemOverviews.textDigest, digestOf(text)),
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
        })
        .from(workItems)
        .where(and(ALIVE, UNFINISHED))
        .orderBy(asc(workItems.position), asc(workItems.id))
        .all()
        .filter((row) => this.find(row) === null)
        .map(({ kind, source, ...text }) => {
          if (!isWorkItemKind(kind) || !isWorkItemSource(source)) {
            throw new Error(
              `The work item ${text.id} has an unknown kind or source`,
            );
          }
          return { ...text, kind, source };
        });
    },

    record({ id, title, description }, overview, createdAt) {
      const current = db
        .select({ id: workItems.id })
        .from(workItems)
        .where(
          and(
            eq(workItems.id, id),
            eq(workItems.title, title),
            eq(workItems.description, description),
          ),
        )
        .get();
      if (current === undefined) return;
      const values = {
        textDigest: digestOf({ title, description }),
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
