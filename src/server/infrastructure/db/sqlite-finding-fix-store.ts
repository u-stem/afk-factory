import { eq } from "drizzle-orm";

import type {
  FindingEntryRecord,
  FindingFixStore,
} from "@/server/application/ports/finding-fix-store";
import { isChangeRequestReplyKind } from "@/server/domain/change-request";
import type { FindingEntryFacts } from "@/server/domain/finding-fix-status";
import { isRunResult } from "@/server/domain/run";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  reviewFindingHandoffs,
  runs,
} from "@/server/infrastructure/db/schema";

function invalid(id: string, field: string): never {
  throw new Error(`Invalid finding entry row ${id}: ${field} invalid_value`);
}

// 答えの2つの列を読み戻す。返すまでは NULL で、返すときに揃って書く。種別は DB では検査しないので、ここで確かめる。
function readReply(
  entryId: string,
  kind: string | null,
  body: string | null,
): FindingEntryFacts["reply"] {
  if (kind === null) return null;
  if (!isChangeRequestReplyKind(kind)) return invalid(entryId, "replyKind");
  if (body === null) return invalid(entryId, "replyBody");
  return { kind, body };
}

/**
 * SQLite に保存した依頼から、レビューの指摘の運ばれ方を読む保存先を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns レビューの指摘を運んだ依頼の中身を読む保存先。
 */
export function createSqliteFindingFixStore(db: AppDatabase): FindingFixStore {
  return {
    listByReviewRun(reviewRunId) {
      const rows = db
        .select({
          entryId: changeRequestEntries.id,
          replyKind: changeRequestEntries.replyKind,
          replyBody: changeRequestEntries.replyBody,
          findingIndex: reviewFindingHandoffs.findingIndex,
          requestId: changeRequests.id,
          workItemId: changeRequests.workItemId,
          requestedAt: changeRequests.requestedAt,
          requestRunId: changeRequests.runId,
          withdrawnAt: changeRequests.withdrawnAt,
          runResult: runs.result,
          runPushedSha: runs.pushedSha,
        })
        .from(reviewFindingHandoffs)
        .innerJoin(
          changeRequestEntries,
          eq(changeRequestEntries.id, reviewFindingHandoffs.entryId),
        )
        .innerJoin(
          changeRequests,
          eq(changeRequests.id, changeRequestEntries.changeRequestId),
        )
        .leftJoin(runs, eq(runs.id, changeRequests.runId))
        .where(eq(reviewFindingHandoffs.reviewRunId, reviewRunId))
        .all();
      return rows.map((row): FindingEntryRecord => {
        const reply = readReply(row.entryId, row.replyKind, row.replyBody);
        if (row.runResult !== null && !isRunResult(row.runResult)) {
          return invalid(row.entryId, "runResult");
        }
        const fixRun =
          row.runResult === null
            ? null
            : { result: row.runResult, pushed: row.runPushedSha !== null };
        const facts: FindingEntryFacts = {
          requestId: row.requestId,
          requestedAt: row.requestedAt,
          // 取り下げは、実行を始めていない依頼にしか付かない。
          request:
            row.withdrawnAt !== null
              ? "withdrawn"
              : row.requestRunId === null
                ? "queued"
                : "started",
          fixRun,
          reply,
        };
        return {
          reviewRunId,
          findingIndex: row.findingIndex,
          workItemId: row.workItemId,
          facts,
        };
      });
    },
  };
}
