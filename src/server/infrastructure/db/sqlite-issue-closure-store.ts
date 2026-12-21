import { and, asc, eq, isNull, or } from "drizzle-orm";

import type { IssueClosureStore } from "@/server/application/ports/issue-closure-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  githubIssueClosures,
  githubIssues,
  workItems,
  workItemSplits,
} from "@/server/infrastructure/db/schema";

// 済んでいない予定の条件。閉じていないか、閉じた後のコメントが残っている。
const isUnfinished = or(
  isNull(githubIssueClosures.closedAt),
  isNull(githubIssueClosures.commentedAt),
);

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
      // 作業項目を完全に消すと、Issue の行は作業項目を指さなくなる。番号は null で、含める。
      // ごみ箱の作業項目と、完全に消した作業項目は含め、呼び出し側が、期限の判定だけをする。
      return (
        db
          .select({
            issueId: githubIssues.githubNodeId,
            repository: githubIssues.repositoryFullName,
            number: githubIssues.number,
            workItemNumber: workItems.number,
            requestedAt: githubIssueClosures.requestedAt,
            closedAt: githubIssueClosures.closedAt,
            commentedAt: githubIssueClosures.commentedAt,
            deletedAt: workItems.deletedAt,
            splitParentId: workItemSplits.parentId,
          })
          .from(githubIssueClosures)
          .innerJoin(
            githubIssues,
            eq(githubIssues.githubNodeId, githubIssueClosures.githubNodeId),
          )
          .leftJoin(workItems, eq(workItems.id, githubIssues.workItemId))
          // 子に分けた親の予定は、子がすべて完了したときに、ファクトリーが足したものである。
          .leftJoin(
            workItemSplits,
            eq(workItemSplits.parentId, githubIssues.workItemId),
          )
          .where(and(isUnfinished, isNull(githubIssueClosures.gaveUpAt)))
          .orderBy(
            asc(githubIssueClosures.requestedAt),
            asc(githubIssueClosures.githubNodeId),
          )
          .all()
          .map(({ deletedAt, splitParentId, ...closure }) => ({
            ...closure,
            reason:
              splitParentId === null
                ? ("no_change_needed" as const)
                : ("children_done" as const),
            // 削除の印がある作業項目は、ごみ箱にある。戻せば、印が外れる。
            inTrash: deletedAt !== null,
          }))
      );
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

    markClosedByOther(issueId, at) {
      db.update(githubIssueClosures)
        .set({ closedAt: at, commentedAt: at })
        .where(
          and(
            eq(githubIssueClosures.githubNodeId, issueId),
            isNull(githubIssueClosures.closedAt),
          ),
        )
        .run();
    },

    markGaveUp(issueId, at) {
      // 済んだ予定(閉じて、コメントも済んだ)には書かない。閉じた記録が、あきらめた記録より先に立つ(`issueCloseStateOf`)ので、
      // 閉じた後のコメントだけをあきらめても、状態は「閉じた」のままである。
      db.update(githubIssueClosures)
        .set({ gaveUpAt: at })
        .where(
          and(
            eq(githubIssueClosures.githubNodeId, issueId),
            isUnfinished,
            isNull(githubIssueClosures.gaveUpAt),
          ),
        )
        .run();
    },
  };
}
