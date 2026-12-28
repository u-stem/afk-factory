import { eq } from "drizzle-orm";

import type { AuditProposalLinkStore } from "@/server/application/ports/audit-proposal-link-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditProposals,
  auditProposalWorkItems,
} from "@/server/infrastructure/db/schema";
import { hasLiveWorkItem } from "@/server/infrastructure/db/sqlite-audit-proposal-store";
import { insertWorkItem } from "@/server/infrastructure/db/sqlite-work-item-repository";

// 「対応する」の扱い。値は domain が決める(`AuditProposalTreatment`)。
const ACCEPTED = "accepted";

/**
 * SQLite に保存する `AuditProposalLinkStore` を作る。
 *
 * 案の台帳の保存先(`createSqliteAuditProposalStore`)とは、ファイルを分ける。
 * 台帳の保存先は、タスクの保存先から呼ばれる(`recordAuditSightings`)ので、タスクを足す関数を、台帳の側から呼ぶと、import が輪になる。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 改善案から足したタスクの、結びの保存先。
 */
export function createSqliteAuditProposalLinkStore(
  db: AppDatabase,
): AuditProposalLinkStore {
  return {
    hasLiveWorkItem: (proposalNumber) => hasLiveWorkItem(db, proposalNumber),

    acceptWithWorkItem({ item, proposalNumber }) {
      // 扱いを書く、結んだタスクを確かめる、タスクと結びを書く、を1つのトランザクションにする。
      // 続けて送った「対応する」が、同時にタスクを足して、重ならないようにする。IMMEDIATE で始める理由は、`addLinkedWorkItem` と同じ。
      return db.transaction(
        (tx) => {
          const proposal = tx
            .select({
              number: auditProposals.number,
              treatment: auditProposals.treatment,
            })
            .from(auditProposals)
            .where(eq(auditProposals.number, proposalNumber))
            .get();
          if (proposal === undefined) return { kind: "not_found" } as const;
          if (proposal.treatment !== ACCEPTED) {
            tx.update(auditProposals)
              .set({ treatment: ACCEPTED })
              .where(eq(auditProposals.number, proposalNumber))
              .run();
          }
          if (hasLiveWorkItem(tx, proposalNumber)) {
            return { kind: "already_linked" } as const;
          }
          const number = insertWorkItem(tx, item);
          tx.insert(auditProposalWorkItems)
            .values({
              workItemId: item.id,
              proposalNumber,
              createdAt: item.createdAt,
            })
            .run();
          return { kind: "created", number } as const;
        },
        { behavior: "immediate" },
      );
    },

    addLinkedWorkItem({ item, images, proposalNumber }) {
      // 案があると確かめてから書く。タスクと画像と結びは、1つのトランザクションで書き、結びのないタスクや、案のない結びを残さない。
      // IMMEDIATE で始める理由は、sqlite-work-item-repository.ts の `move` と同じ。
      return db.transaction(
        (tx) => {
          const proposal = tx
            .select({ number: auditProposals.number })
            .from(auditProposals)
            .where(eq(auditProposals.number, proposalNumber))
            .get();
          if (proposal === undefined) return false;
          insertWorkItem(tx, item, images);
          tx.insert(auditProposalWorkItems)
            .values({
              workItemId: item.id,
              proposalNumber,
              createdAt: item.createdAt,
            })
            .run();
          return true;
        },
        { behavior: "immediate" },
      );
    },
  };
}
