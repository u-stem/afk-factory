import { and, asc, count, countDistinct, eq, gte, ne } from "drizzle-orm";

import type { ImprovementProposalStore } from "@/server/application/ports/improvement-proposal-store";
import { isFailureKind } from "@/server/domain/run";
import { isWorkItemStatus } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { IMPLEMENTATION_ONLY } from "@/server/infrastructure/db/run-filters";
import {
  improvementProposals,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import {
  ALIVE,
  insertWorkItem,
  UNFINISHED,
} from "@/server/infrastructure/db/sqlite-work-item-repository";

// マージを取り込んだ履歴の理由。値は domain が決める(`StatusChangeReason`)。
const PR_MERGED: StatusChangeReason = "pr_merged";

// 再発防止のタスクの、追加元。値は domain が決める(`WorkItemSource`)。
const IMPROVEMENT = "improvement";

/**
 * SQLite に保存する `ImprovementProposalStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 再発防止の元の失敗の保存先。
 */
export function createSqliteImprovementProposalStore(
  db: AppDatabase,
): ImprovementProposalStore {
  return {
    list() {
      return db
        .select({
          workItemId: improvementProposals.workItemId,
          repository: improvementProposals.repository,
          failureKind: improvementProposals.failureKind,
          failedCheck: improvementProposals.failedCheck,
          createdAt: improvementProposals.createdAt,
          status: workItems.status,
          finishedAt: workItems.finishedAt,
          deletedAt: workItems.deletedAt,
        })
        .from(improvementProposals)
        .innerJoin(workItems, eq(workItems.id, improvementProposals.workItemId))
        .orderBy(
          asc(improvementProposals.createdAt),
          asc(improvementProposals.workItemId),
        )
        .all()
        .map((row) => {
          const { failureKind, status } = row;
          // 失敗の種類と状態は DB では検査しない文字列なので、読み戻すときに確かめる。
          if (!isFailureKind(failureKind)) {
            throw new Error(
              `Invalid improvement proposal row ${row.workItemId}: failureKind invalid_value`,
            );
          }
          if (!isWorkItemStatus(status)) {
            throw new Error(
              `Invalid improvement proposal row ${row.workItemId}: status invalid_value`,
            );
          }
          return {
            repository: row.repository,
            failureKind,
            failedCheck: row.failedCheck,
            createdAt: row.createdAt,
            workItem: {
              status,
              finishedAt: row.finishedAt,
              deletedAt: row.deletedAt,
            },
          };
        });
    },

    countUnfinished() {
      return db
        .select({ n: count() })
        .from(improvementProposals)
        .innerJoin(workItems, eq(workItems.id, improvementProposals.workItemId))
        .where(and(ALIVE, UNFINISHED))
        .all()
        .reduce((total, row) => total + row.n, 0);
    },

    countMergedSince(since) {
      // 集計は常に1行を返すので、足し合わせて、行がない場合の分岐を持たずに済ませる。
      return db
        .select({ n: countDistinct(workItemStatusChanges.workItemId) })
        .from(workItemStatusChanges)
        .innerJoin(
          workItems,
          eq(workItems.id, workItemStatusChanges.workItemId),
        )
        .where(
          and(
            eq(workItemStatusChanges.reason, PR_MERGED),
            gte(workItemStatusChanges.changedAt, since),
            ne(workItems.source, IMPROVEMENT),
            IMPLEMENTATION_ONLY,
          ),
        )
        .all()
        .reduce((total, row) => total + row.n, 0);
    },

    add({ item, proposal }) {
      // タスクと記録は、1つのトランザクションで書く。記録のない再発防止のタスクが残ると、同じ失敗で、もう一度足してしまうため。
      // IMMEDIATE で始める理由は、sqlite-work-item-repository.ts の `move` と同じ。
      db.transaction(
        (tx) => {
          insertWorkItem(tx, item);
          tx.insert(improvementProposals)
            .values({
              workItemId: item.id,
              repository: proposal.repository,
              failureKind: proposal.failureKind,
              failedCheck: proposal.failedCheck,
              createdAt: item.createdAt,
            })
            .run();
        },
        { behavior: "immediate" },
      );
    },
  };
}
