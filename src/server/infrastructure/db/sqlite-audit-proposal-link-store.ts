import { eq } from "drizzle-orm";

import type { AuditProposalLinkStore } from "@/server/application/ports/audit-proposal-link-store";
import type { AuditProposalTreatment } from "@/server/domain/audit-proposal-standing";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditProposals,
  auditProposalWorkItems,
} from "@/server/infrastructure/db/schema";
import { insertWorkItem } from "@/server/infrastructure/db/sqlite-work-item-repository";

// タスクを足した案の扱い。値は domain が決める。
const ACCEPTED: AuditProposalTreatment = "accepted";

/**
 * SQLite に保存する `AuditProposalLinkStore` を作る。
 *
 * 案の台帳の保存先(`createSqliteAuditProposalStore`)とは、ファイルを分ける。
 * 台帳の保存先は、タスクの保存先から呼ばれる(`recordAuditSightings`)ので、タスクを足す関数を、台帳の側から呼ぶと、import が輪になる。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 提案から足したタスクの、結びの保存先。
 */
export function createSqliteAuditProposalLinkStore(
  db: AppDatabase,
): AuditProposalLinkStore {
  return {
    addWorkItem({ item, proposalNumber }) {
      // ない番号は、結びの外部キーが断り、タスクも残らない。IMMEDIATE で始める理由は、sqlite-work-item-repository.ts の `move` と同じ。
      db.transaction(
        (tx) => {
          insertWorkItem(tx, item);
          tx.insert(auditProposalWorkItems)
            .values({
              workItemId: item.id,
              proposalNumber,
              createdAt: item.createdAt,
            })
            .run();
          tx.update(auditProposals)
            .set({ treatment: ACCEPTED })
            .where(eq(auditProposals.number, proposalNumber))
            .run();
        },
        { behavior: "immediate" },
      );
    },
  };
}
