import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";

import type {
  PostMergeWatchStore,
  WatchedMerge,
} from "@/server/application/ports/post-merge-watch-store";
import { isPostMergeCi } from "@/server/domain/post-merge";
import { flowOf, WORK_ITEM_KINDS } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";

// 見張るのは、実装の流れの項目の PR だけにする。初期設定の項目の PR は、マージの後の数字に入れない(`sqlite-metrics-source.ts` と同じ決め)。
const IMPLEMENTATION_KINDS = WORK_ITEM_KINDS.filter(
  (kind) => flowOf(kind) === "implementation",
);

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
        .innerJoin(workItems, eq(workItems.id, runs.workItemId))
        .innerJoin(
          workItemStatusChanges,
          and(
            eq(workItemStatusChanges.runId, runs.id),
            eq(workItemStatusChanges.reason, "pr_merged"),
          ),
        )
        .where(
          and(
            inArray(workItems.kind, IMPLEMENTATION_KINDS),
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
