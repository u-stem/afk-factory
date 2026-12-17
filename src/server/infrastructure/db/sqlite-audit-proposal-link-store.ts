import { eq } from "drizzle-orm";

import type { AuditProposalLinkStore } from "@/server/application/ports/audit-proposal-link-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditProposals,
  auditProposalWorkItems,
} from "@/server/infrastructure/db/schema";
import { insertWorkItem } from "@/server/infrastructure/db/sqlite-work-item-repository";

/**
 * SQLite に保存する `AuditProposalLinkStore` を作る。
 *
 * 案の台帳の保存先(`createSqliteAuditProposalStore`)とは、ファイルを分ける。
 * 台帳の保存先は、作業項目の保存先から呼ばれる(`recordAuditSightings`)ので、作業項目を足す関数を、台帳の側から呼ぶと、import が輪になる。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 改善の案から足した作業項目の、結びの保存先。
 */
export function createSqliteAuditProposalLinkStore(
  db: AppDatabase,
): AuditProposalLinkStore {
  return {
    addLinkedWorkItem({ item, proposalNumber }) {
      // 案があると確かめてから書く。項目と結びは、1つのトランザクションで書き、結びのない項目や、案のない結びを残さない。
      // IMMEDIATE で始める理由は、sqlite-work-item-repository.ts の `move` と同じ。
      return db.transaction(
        (tx) => {
          const proposal = tx
            .select({ number: auditProposals.number })
            .from(auditProposals)
            .where(eq(auditProposals.number, proposalNumber))
            .get();
          if (proposal === undefined) return false;
          insertWorkItem(tx, item);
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
