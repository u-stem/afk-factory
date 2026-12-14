import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";

import type {
  MergeProblem,
  PostMergeWatchStore,
  WatchedMerge,
} from "@/server/application/ports/post-merge-watch-store";
import {
  isPostMergeCi,
  type PostMergeCi,
  postMergeProblemOf,
} from "@/server/domain/post-merge";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { IMPLEMENTATION_ONLY } from "@/server/infrastructure/db/run-filters";
import {
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";

// 結果は DB では検査しない文字列なので、読み戻すときに確かめる。
function readCi(runId: string, value: string | null): PostMergeCi | null {
  if (value !== null && !isPostMergeCi(value)) {
    throw new Error(`Invalid run row ${runId}: postMergeCi invalid_value`);
  }
  return value;
}

// 問題を読むための列。
const PROBLEM_COLUMNS = {
  runId: runs.id,
  workItemId: runs.workItemId,
  postMergeCi: runs.postMergeCi,
  revertedAt: runs.revertedAt,
  seenAt: runs.postMergeSeenAt,
};

type ProblemRow = {
  readonly runId: string;
  readonly workItemId: string;
  readonly postMergeCi: string | null;
  readonly revertedAt: Date | null;
  readonly seenAt: Date | null;
};

// 行から、知らせる問題を決める。問題がなければ null。
function problemOf(row: ProblemRow | undefined): MergeProblem | null {
  if (row === undefined) return null;
  const problem = postMergeProblemOf(
    readCi(row.runId, row.postMergeCi),
    row.revertedAt,
  );
  return problem === null
    ? null
    : {
        runId: row.runId,
        workItemId: row.workItemId,
        problem,
        seen: row.seenAt !== null,
      };
}

// 作業項目の、マージのコミットを持つ、いちばん新しい実行。
function latestMergeOf(
  source: Pick<AppDatabase, "select">,
  workItemId: string,
): ProblemRow | undefined {
  return source
    .select(PROBLEM_COLUMNS)
    .from(runs)
    .where(and(eq(runs.workItemId, workItemId), isNotNull(runs.mergeCommitSha)))
    .orderBy(desc(runs.startedAt), desc(runs.id))
    .limit(1)
    .get();
}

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
            // 見張るのは、実装の流れの項目の PR だけにする。初期設定の項目の PR は、マージの後の数字に入らないため。
            IMPLEMENTATION_ONLY,
            isNotNull(runs.mergeCommitSha),
            isNotNull(runs.prNumber),
            gte(workItemStatusChanges.changedAt, new Date(sinceMs)),
            or(isNull(runs.postMergeCi), isNull(runs.revertedAt)),
          ),
        )
        .orderBy(asc(workItemStatusChanges.changedAt), asc(runs.id))
        .all();
      return rows.map((row): WatchedMerge => ({
        ...row,
        postMergeCi: readCi(row.runId, row.postMergeCi),
      }));
    },

    recordCi(runId, result) {
      return (
        db
          .update(runs)
          // 失敗は、確認済みにした問題より新しい問題なので、確認済みの印を外す。
          .set(
            result === "failed"
              ? { postMergeCi: result, postMergeSeenAt: null }
              : { postMergeCi: result },
          )
          .where(and(eq(runs.id, runId), isNull(runs.postMergeCi)))
          .returning({ id: runs.id })
          .all().length > 0
      );
    },

    recordRevert(runId, at) {
      return (
        db
          .update(runs)
          .set({ revertedAt: at, postMergeSeenAt: null })
          .where(and(eq(runs.id, runId), isNull(runs.revertedAt)))
          .returning({ id: runs.id })
          .all().length > 0
      );
    },

    listUnseenProblems() {
      return (
        db
          .select(PROBLEM_COLUMNS)
          .from(runs)
          .innerJoin(workItems, eq(workItems.id, runs.workItemId))
          .where(
            and(
              isNotNull(runs.mergeCommitSha),
              isNull(runs.postMergeSeenAt),
              isNull(workItems.deletedAt),
              or(eq(runs.postMergeCi, "failed"), isNotNull(runs.revertedAt)),
            ),
          )
          .orderBy(asc(runs.startedAt), asc(runs.id))
          .all()
          .map(problemOf)
          // 条件で問題のある行だけを読むので、`problemOf` が null を返すことはない。型を絞るために落とす。
          .filter((found) => found !== null)
      );
    },

    findProblem(workItemId) {
      return problemOf(latestMergeOf(db, workItemId));
    },

    markProblemSeen(workItemId, seen, at) {
      return db.transaction((tx) => {
        const row = latestMergeOf(tx, workItemId);
        if (
          row === undefined ||
          postMergeProblemOf(
            readCi(row.runId, row.postMergeCi),
            row.revertedAt,
          ) !== seen
        ) {
          return false;
        }
        tx.update(runs)
          .set({ postMergeSeenAt: at })
          .where(eq(runs.id, row.runId))
          .run();
        return true;
      });
    },
  };
}
