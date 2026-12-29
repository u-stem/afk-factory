import { and, desc, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { z } from "zod";

import type { AuditDefectStore } from "@/server/application/ports/audit-defect-store";
import { isAuditDefectSeverity } from "@/server/domain/audit-attribution";
import type { AuditDefect } from "@/server/domain/audit-defect";
import { isAuditProposalTreatment } from "@/server/domain/audit-proposal";
import { isWorkItemStatus } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditDefects,
  audits,
  products,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";
import { insertWorkItem } from "@/server/infrastructure/db/sqlite-work-item-repository";

// 扱いの値。domain が決める(`AuditProposalTreatment`)。
const ACCEPTED = "accepted";

// 中止の状態。値は domain が決める(`WorkItemStatus`)。
const CANCELED = "canceled";

// 接続か、トランザクション。読むだけの関数が受ける。
type Source = Pick<AppDatabase, "select">;

const referenceLines = z.array(z.string());

// 不具合から追加したタスク。監査のタスクと同じ表なので、別の名前で結ぶ。
const fixes = alias(workItems, "fixes");

function invalid(number: number, column: string): Error {
  return new Error(
    `Invalid audit defect row ${number}: ${column} invalid_value`,
  );
}

function parsedReferences(number: number, stored: string): readonly string[] {
  try {
    return referenceLines.parse(JSON.parse(stored));
  } catch {
    throw invalid(number, "referenceLines");
  }
}

// 不具合を、監査、見直した PR、プロダクト、追加したタスクと結んで読む。新しい順。
function readDefects(source: Source, number?: number): readonly AuditDefect[] {
  return source
    .select({
      defect: auditDefects,
      auditNumber: workItems.number,
      repository: workItems.repository,
      productId: products.id,
      productName: products.name,
      prRepository: runs.repository,
      prNumber: runs.prNumber,
      originId: runs.workItemId,
      fixId: fixes.id,
      fixNumber: fixes.number,
      fixStatus: fixes.status,
      fixDeletedAt: fixes.deletedAt,
    })
    .from(auditDefects)
    .innerJoin(workItems, eq(workItems.id, auditDefects.workItemId))
    .leftJoin(
      products,
      and(eq(products.id, workItems.productId), isNull(products.deletedAt)),
    )
    .leftJoin(audits, eq(audits.workItemId, auditDefects.workItemId))
    .leftJoin(runs, eq(runs.id, audits.runId))
    .leftJoin(fixes, eq(fixes.id, auditDefects.fixWorkItemId))
    .where(number === undefined ? undefined : eq(auditDefects.number, number))
    .orderBy(desc(auditDefects.createdAt), desc(auditDefects.number))
    .all()
    .map((row): AuditDefect => {
      const { defect } = row;
      const { severity, treatment } = defect;
      if (!isAuditDefectSeverity(severity)) {
        throw invalid(defect.number, "severity");
      }
      if (!isAuditProposalTreatment(treatment)) {
        throw invalid(defect.number, "treatment");
      }
      return {
        number: defect.number,
        severity,
        treatment,
        title: defect.title,
        body: defect.body,
        references: parsedReferences(defect.number, defect.referenceLines),
        at: defect.createdAt,
        audit: { id: defect.workItemId, number: row.auditNumber },
        pullRequest:
          row.prRepository === null || row.prNumber === null
            ? null
            : `${row.prRepository}#${row.prNumber}`,
        originId: row.originId,
        product:
          row.productId === null || row.productName === null
            ? null
            : { id: row.productId, name: row.productName },
        repository: row.repository,
        workItem: liveFixOf(defect.number, row),
      };
    });
}

// 不具合から追加した、生きているタスク。削除の印があるか、中止なら null。
function liveFixOf(
  number: number,
  row: {
    readonly fixId: string | null;
    readonly fixNumber: number | null;
    readonly fixStatus: string | null;
    readonly fixDeletedAt: Date | null;
  },
): AuditDefect["workItem"] {
  const { fixId, fixNumber, fixStatus } = row;
  if (fixId === null || fixNumber === null || fixStatus === null) return null;
  if (!isWorkItemStatus(fixStatus)) throw invalid(number, "fixWorkItemId");
  return row.fixDeletedAt !== null || fixStatus === CANCELED
    ? null
    : { id: fixId, number: fixNumber, status: fixStatus };
}

/**
 * SQLite に保存する `AuditDefectStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 */
export function createSqliteAuditDefectStore(
  db: AppDatabase,
): AuditDefectStore {
  return {
    list: () => readDefects(db),

    find: (number) => readDefects(db, number)[0],

    setTreatment({ number, treatment }) {
      return (
        db
          .update(auditDefects)
          .set({ treatment })
          .where(eq(auditDefects.number, number))
          .returning({ number: auditDefects.number })
          .get() !== undefined
      );
    },

    acceptWithWorkItem({ item, number }) {
      // 確かめてから書くまでを、1つのトランザクションにする。続けて送った操作が、タスクを重ねて追加しないため。
      // IMMEDIATE で始める理由は、sqlite-work-item-repository.ts の `move` と同じ。
      return db.transaction(
        (tx) => {
          const [defect] = readDefects(tx, number);
          if (defect === undefined) return { kind: "not_found" } as const;
          const linked = defect.workItem !== null;
          const added = linked ? undefined : insertWorkItem(tx, item);
          tx.update(auditDefects)
            .set({
              treatment: ACCEPTED,
              ...(linked ? {} : { fixWorkItemId: item.id }),
            })
            .where(eq(auditDefects.number, number))
            .run();
          return added === undefined
            ? ({ kind: "already_linked" } as const)
            : ({ kind: "created", number: added } as const);
        },
        { behavior: "immediate" },
      );
    },
  };
}
