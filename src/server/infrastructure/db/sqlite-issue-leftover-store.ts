import { and, desc, eq, isNull, ne, type SQL, sql } from "drizzle-orm";

import type {
  IssueLeftoverStore,
  IssueLeftoverTarget,
} from "@/server/application/ports/issue-leftover-store";
import { storedDecisionEntry } from "@/server/domain/decision-entry";
import type { LeftoverObservation } from "@/server/domain/issue-leftover";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  githubIssueClosures,
  githubIssueLeftovers,
  githubIssues,
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";

// PR のマージを取り込んだ履歴のうち、タスクごとにいちばん新しい1行。マージの後の CI の記録(`findRecord`)と同じ引き方である。
const LATEST_MERGE_ROW = sql`(select max(c.id) from work_item_status_changes c where c.work_item_id = ${workItems.id} and c.reason = 'pr_merged')`;

// 読んだ様子ごとに、書く列。閉じたと読んでも、開いていた時刻は残す。
function columnsOf(observation: LeftoverObservation, at: Date) {
  switch (observation) {
    case "open":
      return { openSeenAt: at, unreadableAt: null };
    case "closed":
      return { closedSeenAt: at, unreadableAt: null };
    case "unreadable":
      return { unreadableAt: at };
  }
}

/**
 * SQLite に保存する `IssueLeftoverStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 元の Issue が残っていないかの記録の保存先。
 */
export function createSqliteIssueLeftoverStore(
  db: AppDatabase,
): IssueLeftoverStore {
  const select = (condition?: SQL): readonly IssueLeftoverTarget[] =>
    db
      .select({
        workItemId: workItems.id,
        workItemNumber: workItems.number,
        title: workItems.title,
        runId: runs.id,
        mergedAt: workItemStatusChanges.changedAt,
        pullRequest: {
          repository: runs.repository,
          repositoryId: runs.repositoryId,
          number: runs.prNumber,
          url: runs.prUrl,
        },
        issue: {
          id: githubIssues.githubNodeId,
          repository: githubIssues.repositoryFullName,
          repositoryId: githubIssues.repositoryGithubId,
          number: githubIssues.number,
          url: githubIssues.url,
        },
        record: githubIssueLeftovers,
        closure: githubIssueClosures,
      })
      .from(workItems)
      .innerJoin(githubIssues, eq(githubIssues.workItemId, workItems.id))
      .innerJoin(
        workItemStatusChanges,
        eq(workItemStatusChanges.id, LATEST_MERGE_ROW),
      )
      .innerJoin(runs, eq(runs.id, workItemStatusChanges.runId))
      .leftJoin(
        githubIssueLeftovers,
        eq(githubIssueLeftovers.githubNodeId, githubIssues.githubNodeId),
      )
      .leftJoin(
        githubIssueClosures,
        eq(githubIssueClosures.githubNodeId, githubIssues.githubNodeId),
      )
      .where(
        and(
          eq(workItems.status, "done"),
          isNull(workItems.deletedAt),
          ne(workItems.kind, "review"),
          isNull(githubIssueLeftovers.closedSeenAt),
          isNull(githubIssueLeftovers.keptAt),
          condition,
        ),
      )
      .orderBy(desc(workItemStatusChanges.changedAt), desc(workItems.number))
      .all()
      .map(({ record, closure, ...target }) => ({
        ...target,
        record:
          record === null
            ? undefined
            : {
                openSeenAt: record.openSeenAt,
                unreadableAt: record.unreadableAt,
                closedSeenAt: record.closedSeenAt,
                keptAt: record.keptAt,
              },
        closure:
          closure === null
            ? undefined
            : {
                requestedAt: closure.requestedAt,
                commentedAt: closure.commentedAt,
                closedAt: closure.closedAt,
                gaveUpAt: closure.gaveUpAt,
              },
      }));

  return {
    listTargets: () => select(),

    findTarget: (workItemId) => select(eq(workItems.id, workItemId))[0],

    record(observations, at) {
      db.transaction(
        (tx) => {
          for (const [githubNodeId, observation] of observations) {
            const columns = columnsOf(observation, at);
            tx.insert(githubIssueLeftovers)
              .values({ githubNodeId, ...columns })
              .onConflictDoUpdate({
                target: githubIssueLeftovers.githubNodeId,
                set: columns,
                setWhere: isNull(githubIssueLeftovers.closedSeenAt),
              })
              .run();
          }
        },
        { behavior: "immediate" },
      );
    },

    keep(issueId, at, entry) {
      db.update(githubIssueLeftovers)
        .set({ keptAt: at, keptEntry: entry })
        .where(eq(githubIssueLeftovers.githubNodeId, issueId))
        .run();
    },

    decisionOf(workItemId) {
      const row = db
        .select({
          keptAt: githubIssueLeftovers.keptAt,
          keptEntry: githubIssueLeftovers.keptEntry,
          reason: githubIssueClosures.reason,
          entry: githubIssueClosures.entry,
          closedAt: githubIssueClosures.closedAt,
          gaveUpAt: githubIssueClosures.gaveUpAt,
        })
        .from(githubIssues)
        .leftJoin(
          githubIssueLeftovers,
          eq(githubIssueLeftovers.githubNodeId, githubIssues.githubNodeId),
        )
        .leftJoin(
          githubIssueClosures,
          eq(githubIssueClosures.githubNodeId, githubIssues.githubNodeId),
        )
        .where(eq(githubIssues.workItemId, workItemId))
        .get();
      if (row === undefined) return undefined;
      if (row.keptAt !== null) {
        return { action: "keep", entry: storedDecisionEntry(row.keptEntry) };
      }
      // 閉じた後のコメントだけをあきらめた予定は、閉じてあるので、選んだことが効いている。
      const stands = row.closedAt !== null || row.gaveUpAt === null;
      return row.reason === "left_open_after_merge" && stands
        ? { action: "close", entry: storedDecisionEntry(row.entry) }
        : undefined;
    },
  };
}
