import { and, eq, inArray, isNull } from "drizzle-orm";

import type { AuditDefectFinding } from "@/server/domain/audit-attribution";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { auditDefects } from "@/server/infrastructure/db/schema";

// 扱いの初めの値。domain が決める(`AuditProposalTreatment`)。
const OPEN = "open";

// drizzle の bun:sqlite のトランザクションの引数の型。
type Transaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

/**
 * 監査が見つけた不具合を書き直す。状態を移すのと同じトランザクションの中で呼ぶ。
 *
 * 前の報告の不具合のうち、人がまだ決めていないものだけを消してから書く。続きの実行とやり直しで、同じ不具合を二重に並べないため。
 *
 * 読み書きの保存先(`createSqliteAuditDefectStore`)とは、ファイルを分ける。
 * 保存先はタスクを追加する関数を呼ぶので、タスクの保存先からここを呼ぶと、import が輪になる。
 *
 * @param tx 状態を書いたトランザクション。
 * @param input `workItemId` は監査のタスク。`at` は報告が確定した時刻。`defects` は書く不具合。
 */
export function recordAuditDefects(
  tx: Transaction,
  input: {
    readonly workItemId: string;
    readonly at: Date;
    readonly defects: readonly AuditDefectFinding[];
  },
): void {
  tx.delete(auditDefects)
    .where(
      and(
        eq(auditDefects.workItemId, input.workItemId),
        eq(auditDefects.treatment, OPEN),
        isNull(auditDefects.fixWorkItemId),
      ),
    )
    .run();
  for (const { severity, title, body, references } of input.defects) {
    tx.insert(auditDefects)
      .values({
        workItemId: input.workItemId,
        severity,
        treatment: OPEN,
        title,
        body,
        referenceLines: JSON.stringify(references),
        createdAt: input.at,
      })
      .run();
  }
}

/**
 * タスクを完全に消す前に、不具合の行からの参照を外す。
 *
 * 監査のタスクを消すときは、その不具合も消す。不具合から追加したタスクを消すときは、結びだけを外す。
 *
 * @param tx タスクを消すトランザクション。
 * @param workItemIds 消すタスクの ID。
 */
export function forgetAuditDefects(
  tx: Transaction,
  workItemIds: string[],
): void {
  tx.delete(auditDefects)
    .where(inArray(auditDefects.workItemId, workItemIds))
    .run();
  tx.update(auditDefects)
    .set({ fixWorkItemId: null })
    .where(inArray(auditDefects.fixWorkItemId, workItemIds))
    .run();
}
