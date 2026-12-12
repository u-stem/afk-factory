import { and, asc, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";

import type { PostMergeWatchStore } from "@/server/application/ports/post-merge-watch-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runs, workItemStatusChanges } from "@/server/infrastructure/db/schema";

/**
 * SQLite に保存する `PostMergeWatchStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns マージの後の監視の保存先。
 */
export function createSqlitePostMergeWatchStore(
  db: AppDatabase,
): PostMergeWatchStore {
  return {
    listWatched(sinceMs) {
      const rows = db
        .select({
          runId: runs.id,
          repository: runs.repository,
          // 条件で NULL を除くので、NULL でない値として読む。
          prNumber: sql<number>`${runs.prNumber}`,
          mergeCommitSha: sql<string>`${runs.mergeCommitSha}`,
          mergedAt: workItemStatusChanges.changedAt,
        })
        .from(runs)
        .innerJoin(
          workItemStatusChanges,
          and(
            eq(workItemStatusChanges.runId, runs.id),
            eq(workItemStatusChanges.reason, "pr_merged"),
          ),
        )
        .where(
          and(
            isNotNull(runs.mergeCommitSha),
            isNotNull(runs.prNumber),
            gte(workItemStatusChanges.changedAt, new Date(sinceMs)),
            isNull(runs.postMergeCi),
          ),
        )
        .orderBy(asc(workItemStatusChanges.changedAt), asc(runs.id))
        .all();
      return rows;
    },

    recordCi(runId, result) {
      return (
        db
          .update(runs)
          .set({ postMergeCi: result })
          .where(and(eq(runs.id, runId), isNull(runs.postMergeCi)))
          .returning({ id: runs.id })
          .all().length > 0
      );
    },
  };
}
