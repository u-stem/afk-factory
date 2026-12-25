import { and, eq, gte, lt, ne, sql } from "drizzle-orm";

import type { InternalErrorStore } from "@/server/application/ports/internal-error-store";
import {
  INTERNAL_ERROR_KIND_LIMIT,
  internalErrorBucket,
  type InternalErrorCount,
  isInternalErrorKind,
  isInternalErrorSource,
  OTHER_INTERNAL_ERROR,
} from "@/server/domain/internal-error";
import {
  advanceFailureRecording,
  beginFailureRecording,
  failureRecordedSince,
} from "@/server/infrastructure/db/failure-recording";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { internalErrorCounts } from "@/server/infrastructure/db/schema";

// `failure_recording` の、内部エラーの行。
const SUBJECT = "internal_errors";

// 名前の並びを、実行する環境の言語によらず決める。
function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * SQLite に保存する `InternalErrorStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 内部エラーの件数の保存先。
 */
export function createSqliteInternalErrorStore(
  db: AppDatabase,
): InternalErrorStore {
  return {
    beginRecording(at) {
      beginFailureRecording(db, SUBJECT, at);
    },
    recordedSince: () => failureRecordedSince(db, SUBJECT),
    add({ at, source, kind }) {
      const bucketStart = new Date(internalErrorBucket(at.getTime()));
      // 種類の数を読んでから書くので、書く鍵を先に取る。
      db.transaction(
        (tx) => {
          const kinds = tx
            .select({ kind: internalErrorCounts.kind })
            .from(internalErrorCounts)
            .where(
              and(
                eq(internalErrorCounts.bucketStart, bucketStart),
                eq(internalErrorCounts.source, source),
                ne(internalErrorCounts.kind, OTHER_INTERNAL_ERROR),
              ),
            )
            .all()
            .map((row) => row.kind);
          const fits =
            isInternalErrorKind(kind) &&
            (kinds.includes(kind) || kinds.length < INTERNAL_ERROR_KIND_LIMIT);
          tx.insert(internalErrorCounts)
            .values({
              bucketStart,
              source,
              kind: fits ? kind : OTHER_INTERNAL_ERROR,
              count: 1,
            })
            .onConflictDoUpdate({
              target: [
                internalErrorCounts.bucketStart,
                internalErrorCounts.source,
                internalErrorCounts.kind,
              ],
              set: { count: sql`${internalErrorCounts.count} + 1` },
            })
            .run();
        },
        { behavior: "immediate" },
      );
    },
    countIn({ since, until }) {
      const rows = db
        .select({
          source: internalErrorCounts.source,
          kind: internalErrorCounts.kind,
          count: sql<number>`sum(${internalErrorCounts.count})`,
        })
        .from(internalErrorCounts)
        .where(
          and(
            since === null
              ? undefined
              : gte(internalErrorCounts.bucketStart, since),
            until === null
              ? undefined
              : lt(internalErrorCounts.bucketStart, until),
          ),
        )
        .groupBy(internalErrorCounts.source, internalErrorCounts.kind)
        .all();
      // 知らない名前どうしは、同じ組にまとまる。
      const merged = new Map<string, InternalErrorCount>();
      for (const row of rows) {
        const source = isInternalErrorSource(row.source)
          ? row.source
          : OTHER_INTERNAL_ERROR;
        const kind = isInternalErrorKind(row.kind)
          ? row.kind
          : OTHER_INTERNAL_ERROR;
        const key = `${source}\n${kind}`;
        const count = (merged.get(key)?.count ?? 0) + row.count;
        merged.set(key, { source, kind, count });
      }
      return [...merged.values()].sort(
        (a, b) =>
          b.count - a.count ||
          compareText(a.source, b.source) ||
          compareText(a.kind, b.kind),
      );
    },
    countByHour: (since) =>
      db
        .select({
          bucketStart: internalErrorCounts.bucketStart,
          count: sql<number>`sum(${internalErrorCounts.count})`,
        })
        .from(internalErrorCounts)
        .where(gte(internalErrorCounts.bucketStart, new Date(since)))
        .groupBy(internalErrorCounts.bucketStart)
        .all()
        .map(({ bucketStart, count }) => ({
          bucketStart: bucketStart.getTime(),
          count,
        })),
    purgeBefore(threshold) {
      const before = new Date(threshold);
      return db.transaction(
        (tx) => {
          const purged = tx
            .delete(internalErrorCounts)
            .where(lt(internalErrorCounts.bucketStart, before))
            .returning({ count: internalErrorCounts.count })
            .all().length;
          advanceFailureRecording(tx, SUBJECT, before);
          return purged;
        },
        { behavior: "immediate" },
      );
    },
  };
}
