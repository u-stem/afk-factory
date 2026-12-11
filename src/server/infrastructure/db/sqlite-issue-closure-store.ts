import { and, asc, eq, isNull } from "drizzle-orm";

import type { IssueClosureStore } from "@/server/application/ports/issue-closure-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  githubIssueClosures,
  githubIssues,
  workItems,
} from "@/server/infrastructure/db/schema";

/**
 * SQLite に保存する `IssueClosureStore` を作る。
 *
 * 予定の行を足すのは、`WorkItemRepository.finish` である(完了と同じトランザクションで足すため)。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 元の Issue を閉じる予定の保存先。
 */
export function createSqliteIssueClosureStore(
  db: AppDatabase,
): IssueClosureStore {
  return {
    findByWorkItem(workItemId) {
      return db
        .select({
          requestedAt: githubIssueClosures.requestedAt,
          commentedAt: githubIssueClosures.commentedAt,
          closedAt: githubIssueClosures.closedAt,
          gaveUpAt: githubIssueClosures.gaveUpAt,
        })
        .from(githubIssueClosures)
        .innerJoin(
          githubIssues,
          eq(githubIssues.githubNodeId, githubIssueClosures.githubNodeId),
        )
        .where(eq(githubIssues.workItemId, workItemId))
        .get();
    },

    listPending() {
      // 作業項目を完全に消すと、Issue の行は作業項目を指さなくなる。番号が読めないので、含めない。
      return db
        .select({
          issueId: githubIssues.githubNodeId,
          repository: githubIssues.repositoryFullName,
          number: githubIssues.number,
          workItemNumber: workItems.number,
          requestedAt: githubIssueClosures.requestedAt,
          commentedAt: githubIssueClosures.commentedAt,
        })
        .from(githubIssueClosures)
        .innerJoin(
          githubIssues,
          eq(githubIssues.githubNodeId, githubIssueClosures.githubNodeId),
        )
        .innerJoin(workItems, eq(workItems.id, githubIssues.workItemId))
        .where(
          and(
            isNull(githubIssueClosures.closedAt),
            isNull(githubIssueClosures.gaveUpAt),
          ),
        )
        .orderBy(
          asc(githubIssueClosures.requestedAt),
          asc(githubIssueClosures.githubNodeId),
        )
        .all();
    },

    markCommented(issueId, at) {
      db.update(githubIssueClosures)
        .set({ commentedAt: at })
        .where(
          and(
            eq(githubIssueClosures.githubNodeId, issueId),
            isNull(githubIssueClosures.commentedAt),
          ),
        )
        .run();
    },

    markClosed(issueId, at) {
      db.update(githubIssueClosures)
        .set({ closedAt: at })
        .where(
          and(
            eq(githubIssueClosures.githubNodeId, issueId),
            isNull(githubIssueClosures.closedAt),
          ),
        )
        .run();
    },

    markGaveUp(issueId, at) {
      // 閉じた予定には書かない。閉じた記録が、あきらめた記録より先に立つ(`issueCloseStateOf`)が、閉じた予定を、あきらめたことにもしない。
      db.update(githubIssueClosures)
        .set({ gaveUpAt: at })
        .where(
          and(
            eq(githubIssueClosures.githubNodeId, issueId),
            isNull(githubIssueClosures.closedAt),
            isNull(githubIssueClosures.gaveUpAt),
          ),
        )
        .run();
    },
  };
}
