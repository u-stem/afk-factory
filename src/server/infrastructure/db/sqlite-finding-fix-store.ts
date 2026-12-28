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
  workItems,
} from "@/server/infrastructure/db/schema";

/**
 * 指摘を運んだ依頼の中身を、依頼と、依頼が始めた実行と、元のタスクと結んで読む問い合わせを作る。
 *
 * 指摘ごとの状態(`judgeFindingFix`)に要る列を、すべて持つ。行から中身を作るのは `findingEntryFactsOf` である。
 * 画面が1つのレビューの実行を読むとき(`listByReviewRun`)と、期間の数字が、期間の中の指摘を読むときが、同じ結びを使う。
 * 呼ぶ側が、`where` で絞る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 絞る前の問い合わせ。
 */
export function findingEntryQuery(db: AppDatabase) {
  return db
    .select({
      entryId: changeRequestEntries.id,
      replyKind: changeRequestEntries.replyKind,
      replyBody: changeRequestEntries.replyBody,
      reviewRunId: reviewFindingHandoffs.reviewRunId,
      findingIndex: reviewFindingHandoffs.findingIndex,
      label: reviewFindingHandoffs.label,
      requestId: changeRequests.id,
      workItemId: changeRequests.workItemId,
      requestedAt: changeRequests.requestedAt,
      requestRunId: changeRequests.runId,
      withdrawnAt: changeRequests.withdrawnAt,
      runResult: runs.result,
      runPushedSha: runs.pushedSha,
      originId: workItems.id,
      originDeletedAt: workItems.deletedAt,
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
    .leftJoin(workItems, eq(workItems.id, changeRequests.workItemId));
}

/** `findingEntryQuery` が返す1行。 */
export type FindingEntryRow = ReturnType<
  ReturnType<typeof findingEntryQuery>["all"]
>[number];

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
 * `findingEntryQuery` の1行から、指摘の状態の材料を作る。
 *
 * 値が正しくなければ、行の ID を付けた例外を投げる。
 *
 * @param row 読んだ1行。
 * @returns 指摘を運んだ依頼の中身についての材料。
 */
export function findingEntryFactsOf(row: FindingEntryRow): FindingEntryFacts {
  const reply = readReply(row.entryId, row.replyKind, row.replyBody);
  if (row.runResult !== null && !isRunResult(row.runResult)) {
    return invalid(row.entryId, "runResult");
  }
  const fixRun =
    row.runResult === null
      ? null
      : { result: row.runResult, pushed: row.runPushedSha !== null };
  return {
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
      return findingEntryQuery(db)
        .where(eq(reviewFindingHandoffs.reviewRunId, reviewRunId))
        .all()
        .map((row): FindingEntryRecord => ({
          reviewRunId,
          findingIndex: row.findingIndex,
          workItemId: row.workItemId,
          facts: findingEntryFactsOf(row),
        }));
    },
  };
}
