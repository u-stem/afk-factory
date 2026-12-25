import { and, desc, eq, isNull, lt, ne } from "drizzle-orm";

import type { ServerStartStore } from "@/server/application/ports/server-start-store";
import { isServerStopSignal } from "@/server/domain/server-start";
import {
  advanceFailureRecording,
  beginFailureRecording,
} from "@/server/infrastructure/db/failure-recording";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { serverStarts } from "@/server/infrastructure/db/schema";

/**
 * SQLite に保存する `ServerStartStore` を作る。
 *
 * 新しさは、時刻でなく ID で決める。時計が戻っても、直前の起動を取り違えないため。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns サーバーの起動の記録の保存先。
 */
export function createSqliteServerStartStore(
  db: AppDatabase,
): ServerStartStore {
  const latestRow = (reader: Pick<AppDatabase, "select">) =>
    reader
      .select()
      .from(serverStarts)
      .orderBy(desc(serverStarts.id))
      .limit(1)
      .get();

  return {
    latest() {
      const row = latestRow(db);
      if (row === undefined) return null;
      const { pid, startedAt, endedAt, endedBy } = row;
      return {
        pid,
        startedAt,
        end:
          endedAt === null
            ? null
            : { at: endedAt, by: isServerStopSignal(endedBy) ? endedBy : null },
      };
    },
    add: (start) =>
      db.transaction(
        (tx) => {
          beginFailureRecording(tx, "server_starts", start.startedAt);
          return tx
            .insert(serverStarts)
            .values(start)
            .returning({ id: serverStarts.id })
            .get().id;
        },
        { behavior: "immediate" },
      ),
    end(id, { at, by }) {
      db.update(serverStarts)
        .set({ endedAt: at, endedBy: by })
        .where(and(eq(serverStarts.id, id), isNull(serverStarts.endedAt)))
        .run();
    },
    purgeBefore(threshold) {
      const before = new Date(threshold);
      return db.transaction(
        (tx) => {
          const latest = latestRow(tx);
          const purged =
            latest === undefined
              ? 0
              : tx
                  .delete(serverStarts)
                  .where(
                    and(
                      lt(serverStarts.startedAt, before),
                      ne(serverStarts.id, latest.id),
                    ),
                  )
                  .returning({ id: serverStarts.id })
                  .all().length;
          advanceFailureRecording(tx, "server_starts", before);
          return purged;
        },
        { behavior: "immediate" },
      );
    },
  };
}
