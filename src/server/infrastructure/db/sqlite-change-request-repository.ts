import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import {
  type ChangeRequest,
  type ChangeRequestEntry,
  type ChangeRequestReply,
  isChangeRequestEntryKind,
  isChangeRequestReplyKind,
} from "@/server/domain/change-request";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
} from "@/server/infrastructure/db/schema";

// 実行を始めていなくて、取り下げてもいない依頼。
const QUEUED = [
  isNull(changeRequests.runId),
  isNull(changeRequests.withdrawnAt),
];

type RequestRow = typeof changeRequests.$inferSelect;

// 中身の行の、答えの3つの列を読み戻す。3つは、返すまで NULL で、返すときに揃って書く。
// 種別は DB では検査しない文字列なので、読み戻すときに確かめる。揃っていない行は、正しくない行として扱う。
function toReply(
  row: typeof changeRequestEntries.$inferSelect,
): ChangeRequestReply | null {
  const { replyKind, replyBody, repliedAt } = row;
  if (replyKind === null && replyBody === null && repliedAt === null) {
    return null;
  }
  if (replyKind === null || replyBody === null || repliedAt === null) {
    throw new Error(
      `Invalid change request entry row ${row.id}: reply incomplete`,
    );
  }
  if (!isChangeRequestReplyKind(replyKind)) {
    throw new Error(
      `Invalid change request entry row ${row.id}: replyKind invalid_value`,
    );
  }
  return { kind: replyKind, body: replyBody, repliedAt };
}

// 依頼の行に、中身を並び順に付ける。種別は DB では検査しない文字列なので、読み戻すときに確かめる。
// 中身は、依頼の数にかかわらず、1回の問い合わせで読む。
function toChangeRequests(
  db: AppDatabase,
  rows: readonly RequestRow[],
): ChangeRequest[] {
  // 空の `IN ()` は書けないので、読まずに返す。
  if (rows.length === 0) return [];
  const entryRows = db
    .select()
    .from(changeRequestEntries)
    .where(
      inArray(
        changeRequestEntries.changeRequestId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(changeRequestEntries.position), asc(changeRequestEntries.id))
    .all();
  const byRequest = new Map<string, ChangeRequestEntry[]>();
  for (const entry of entryRows) {
    const { kind } = entry;
    if (!isChangeRequestEntryKind(kind)) {
      throw new Error(
        `Invalid change request entry row ${entry.id}: kind invalid_value`,
      );
    }
    const entries = byRequest.get(entry.changeRequestId) ?? [];
    entries.push({
      id: entry.id,
      kind,
      body: entry.body,
      reply: toReply(entry),
    });
    byRequest.set(entry.changeRequestId, entries);
  }
  return rows.map((row) => {
    const entries = byRequest.get(row.id);
    if (entries === undefined) {
      throw new Error(`Invalid change request row ${row.id}: entries missing`);
    }
    return { ...row, entries };
  });
}

/**
 * SQLite に保存する `ChangeRequestRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 修正依頼の保存先。
 */
export function createSqliteChangeRequestRepository(
  db: AppDatabase,
): ChangeRequestRepository {
  return {
    add(request) {
      if (request.entries.length === 0) {
        throw new Error(
          `Change request ${request.id} has no entries; a request needs at least one`,
        );
      }
      const { entries, ...row } = request;
      db.transaction(
        (tx) => {
          tx.insert(changeRequests)
            .values({ ...row, runId: null, withdrawnAt: null })
            .run();
          tx.insert(changeRequestEntries)
            .values(
              entries.map((entry, position) => ({
                ...entry,
                changeRequestId: row.id,
                position,
              })),
            )
            .run();
        },
        { behavior: "immediate" },
      );
    },

    recordReplies(replies, at) {
      db.transaction(
        (tx) => {
          for (const reply of replies) {
            tx.update(changeRequestEntries)
              .set({
                replyKind: reply.kind,
                replyBody: reply.body,
                repliedAt: at,
              })
              .where(eq(changeRequestEntries.id, reply.entryId))
              .run();
          }
        },
        { behavior: "immediate" },
      );
    },

    findQueued(workItemId) {
      const row = db
        .select()
        .from(changeRequests)
        .where(and(eq(changeRequests.workItemId, workItemId), ...QUEUED))
        .get();
      return row === undefined ? undefined : toChangeRequests(db, [row])[0];
    },

    findByRunId(runId) {
      const row = db
        .select()
        .from(changeRequests)
        .where(eq(changeRequests.runId, runId))
        .get();
      return row === undefined ? undefined : toChangeRequests(db, [row])[0];
    },

    listQueued() {
      return toChangeRequests(
        db,
        db
          .select()
          .from(changeRequests)
          .where(and(...QUEUED))
          .orderBy(asc(changeRequests.requestedAt), asc(changeRequests.id))
          .all(),
      );
    },

    listStartedByWorkItem(workItemId) {
      return toChangeRequests(
        db,
        db
          .select()
          .from(changeRequests)
          .where(
            and(
              eq(changeRequests.workItemId, workItemId),
              isNotNull(changeRequests.runId),
            ),
          )
          .orderBy(desc(changeRequests.requestedAt), desc(changeRequests.id))
          .all(),
      );
    },

    withdrawQueued(workItemId, at) {
      return (
        db
          .update(changeRequests)
          .set({ withdrawnAt: at })
          .where(and(eq(changeRequests.workItemId, workItemId), ...QUEUED))
          .returning({ id: changeRequests.id })
          .all().length > 0
      );
    },
  };
}
