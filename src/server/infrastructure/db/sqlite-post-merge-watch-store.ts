import { and, asc, eq, gte, isNotNull, isNull, or, sql } from "drizzle-orm";

import type {
  PostMergeWatchStore,
  WatchedMerge,
} from "@/server/application/ports/post-merge-watch-store";
import { isPostMergeCi } from "@/server/domain/post-merge";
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
          defaultBranch: runs.defaultBranch,
          mergedAt: workItemStatusChanges.changedAt,
          postMergeCi: runs.postMergeCi,
          revertedAt: runs.revertedAt,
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
            or(isNull(runs.postMergeCi), isNull(runs.revertedAt)),
          ),
        )
        .orderBy(asc(workItemStatusChanges.changedAt), asc(runs.id))
        .all();
      return rows.map((row): WatchedMerge => {
        const { postMergeCi } = row;
        // 結果は DB では検査しない文字列なので、読み戻すときに確かめる。
        if (postMergeCi !== null && !isPostMergeCi(postMergeCi)) {
          throw new Error(
            `Invalid run row ${row.runId}: postMergeCi invalid_value`,
          );
        }
        return { ...row, postMergeCi };
      });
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

    recordRevert(runId, at) {
      return (
        db
          .update(runs)
          .set({ revertedAt: at })
          .where(and(eq(runs.id, runId), isNull(runs.revertedAt)))
          .returning({ id: runs.id })
          .all().length > 0
      );
    },
  };
}
