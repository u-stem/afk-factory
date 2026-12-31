import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";

import type {
  PostMergeCheck,
  PostMergeWatchStore,
} from "@/server/application/ports/post-merge-watch-store";
import {
  canReplacePostMergeCi,
  isPostMergeCi,
  type PostMergeCi,
} from "@/server/domain/post-merge";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { recordStatusChange } from "@/server/infrastructure/db/sqlite-work-item-repository";

// 結果は DB では検査しない文字列なので、読み戻すときに確かめる。
function readCi(runId: string, value: string | null): PostMergeCi | null {
  if (value !== null && !isPostMergeCi(value)) {
    throw new Error(`Invalid run row ${runId}: postMergeCi invalid_value`);
  }
  return value;
}

// drizzle の bun:sqlite のトランザクションの引数の型。
type Transaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

// タスクが CI を待っているときの、PR を作った実行のタスクと、記録した結果。待っていなければ undefined。
function waitingRun(
  tx: Transaction,
  runId: string,
):
  { readonly workItemId: string; readonly ci: PostMergeCi | null } | undefined {
  const row = tx
    .select({
      workItemId: runs.workItemId,
      status: workItems.status,
      ci: runs.postMergeCi,
    })
    .from(runs)
    .innerJoin(workItems, eq(workItems.id, runs.workItemId))
    .where(eq(runs.id, runId))
    .get();
  return row?.status === "merge_checking"
    ? { workItemId: row.workItemId, ci: readCi(runId, row.ci) }
    : undefined;
}

// CI を待つタスクを完了にし、履歴に1行足す。履歴は、PR を作った実行に結ぶ。
function finishWaiting(
  tx: Transaction,
  workItemId: string,
  runId: string,
  at: Date,
  reason:
    | "post_merge_ci_passed"
    | "post_merge_ci_none"
    | "post_merge_unwatched"
    | "post_merge_ci_recovered",
): void {
  tx.update(workItems)
    .set({ status: "done", finishedAt: at })
    .where(eq(workItems.id, workItemId))
    .run();
  recordStatusChange(tx, workItemId, "merge_checking", "done", {
    at,
    actor: "factory",
    reason,
    runId,
  });
}

// マージを取り込んだ履歴のうち、タスクが今の CI の待ちに入ったときの行(タスクごとに、いちばん新しい1行)。
const CHECKING_MERGE_ROW = sql`(select max(c.id) from work_item_status_changes c where c.work_item_id = ${workItems.id} and c.reason = 'pr_merged' and c.to_status = 'merge_checking')`;

/**
 * SQLite に保存する `PostMergeWatchStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns マージの後の CI の保存先。
 */
export function createSqlitePostMergeWatchStore(
  db: AppDatabase,
): PostMergeWatchStore {
  return {
    listChecking() {
      return db
        .select({
          runId: runs.id,
          workItemId: workItems.id,
          repository: runs.repository,
          // 条件で NULL を除くので、NULL でない値として読む。
          prNumber: sql<number>`${runs.prNumber}`,
          mergeCommitSha: sql<string>`${runs.mergeCommitSha}`,
          mergedAt: workItemStatusChanges.changedAt,
          ci: runs.postMergeCi,
        })
        .from(workItems)
        .innerJoin(
          workItemStatusChanges,
          eq(workItemStatusChanges.id, CHECKING_MERGE_ROW),
        )
        .innerJoin(runs, eq(runs.id, workItemStatusChanges.runId))
        .where(
          and(
            eq(workItems.status, "merge_checking"),
            isNotNull(runs.mergeCommitSha),
            isNotNull(runs.prNumber),
          ),
        )
        .orderBy(asc(workItemStatusChanges.changedAt), asc(runs.id))
        .all()
        .map((row): PostMergeCheck => ({
          ...row,
          ci: readCi(row.runId, row.ci),
        }));
    },

    findRecord(workItemId) {
      const row = db
        .select({
          runId: runs.id,
          mergedAt: workItemStatusChanges.changedAt,
          ci: runs.postMergeCi,
        })
        .from(workItemStatusChanges)
        .innerJoin(runs, eq(runs.id, workItemStatusChanges.runId))
        .where(
          and(
            eq(workItemStatusChanges.workItemId, workItemId),
            eq(workItemStatusChanges.reason, "pr_merged"),
          ),
        )
        .orderBy(desc(workItemStatusChanges.id))
        .limit(1)
        .get();
      return row === undefined
        ? null
        : { ...row, ci: readCi(row.runId, row.ci) };
    },

    recordCi(runId, result, at) {
      return db.transaction(
        (tx) => {
          const waiting = waitingRun(tx, runId);
          if (
            waiting === undefined ||
            !canReplacePostMergeCi(waiting.ci, result)
          ) {
            return false;
          }
          tx.update(runs)
            .set({ postMergeCi: result })
            .where(eq(runs.id, runId))
            .run();
          // 失敗は、後で成功を書くか、既定のブランチの CI が通るか、人が完了にするまで、タスクを CI の待ちに残す。
          if (result !== "failed") {
            finishWaiting(
              tx,
              waiting.workItemId,
              runId,
              at,
              result === "passed"
                ? "post_merge_ci_passed"
                : "post_merge_ci_none",
            );
          }
          return true;
        },
        { behavior: "immediate" },
      );
    },

    releaseUnwatched(runId, at) {
      return db.transaction(
        (tx) => {
          const waiting = waitingRun(tx, runId);
          if (waiting === undefined || waiting.ci !== null) return false;
          finishWaiting(
            tx,
            waiting.workItemId,
            runId,
            at,
            "post_merge_unwatched",
          );
          return true;
        },
        { behavior: "immediate" },
      );
    },

    finishRecovered(runId, at) {
      return db.transaction(
        (tx) => {
          const waiting = waitingRun(tx, runId);
          if (waiting?.ci !== "failed") return false;
          finishWaiting(
            tx,
            waiting.workItemId,
            runId,
            at,
            "post_merge_ci_recovered",
          );
          return true;
        },
        { behavior: "immediate" },
      );
    },
  };
}
