import { and, asc, eq, isNull, or, sql } from "drizzle-orm";

import type { IssueClosureStore } from "@/server/application/ports/issue-closure-store";
import { isIssueClosureReason } from "@/server/domain/issue-closure";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  githubIssueClosures,
  githubIssues,
  workItems,
} from "@/server/infrastructure/db/schema";

// 済んでいない予定の条件。閉じていないか、閉じた後のコメントが残っている。
const isUnfinished = or(
  isNull(githubIssueClosures.closedAt),
  isNull(githubIssueClosures.commentedAt),
);

/**
 * SQLite に保存する `IssueClosureStore` を作る。
 *
 * 完了と一緒に閉じる予定の行は、`WorkItemRepository.finish` が足す(完了と同じトランザクションで足すため)。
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

    request(issueId, reason, at, entry) {
      db.insert(githubIssueClosures)
        .values({ githubNodeId: issueId, requestedAt: at, reason, entry })
        .onConflictDoUpdate({
          target: githubIssueClosures.githubNodeId,
          set: { requestedAt: at, reason, entry, gaveUpAt: null },
          // あきらめた予定だけを入れ直す。閉じた後のコメントをあきらめた予定は、閉じているので、入れ直さない。
          setWhere: sql`${githubIssueClosures.gaveUpAt} is not null and ${githubIssueClosures.closedAt} is null`,
        })
        .run();
    },

    listPending() {
      // タスクを完全に消すと、Issue の行はタスクを指さなくなる。番号は null で、含める。
      // ごみ箱のタスクと、完全に消したタスクは含め、呼び出し側が、期限の判定だけをする。
      return db
        .select({
          issueId: githubIssues.githubNodeId,
          repository: githubIssues.repositoryFullName,
          number: githubIssues.number,
          workItemNumber: workItems.number,
          requestedAt: githubIssueClosures.requestedAt,
          closedAt: githubIssueClosures.closedAt,
          commentedAt: githubIssueClosures.commentedAt,
          deletedAt: workItems.deletedAt,
          reason: githubIssueClosures.reason,
        })
        .from(githubIssueClosures)
        .innerJoin(
          githubIssues,
          eq(githubIssues.githubNodeId, githubIssueClosures.githubNodeId),
        )
        .leftJoin(workItems, eq(workItems.id, githubIssues.workItemId))
        .where(and(isUnfinished, isNull(githubIssueClosures.gaveUpAt)))
        .orderBy(
          asc(githubIssueClosures.requestedAt),
          asc(githubIssueClosures.githubNodeId),
        )
        .all()
        .map(({ deletedAt, reason, ...closure }) => {
          // 読めない理由は、変更不要と言い換えずに断る。閉じた後のコメントに、事実と違う理由を書かないため。
          if (!isIssueClosureReason(reason)) {
            throw new Error(
              `Issue closure ${closure.issueId} has an unknown reason ${reason}`,
            );
          }
          return {
            ...closure,
            reason,
            // 削除の印があるタスクは、ごみ箱にある。戻せば、印が外れる。
            inTrash: deletedAt !== null,
          };
        });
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
