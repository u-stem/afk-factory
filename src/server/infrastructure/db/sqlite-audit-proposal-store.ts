import { asc, eq, sql } from "drizzle-orm";

import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import {
  type AuditSighting,
  isAuditFixTarget,
  isAuditPreventableStage,
  isAuditSeverity,
  proposalTitleKey,
} from "@/server/domain/audit-attribution";
import {
  type AuditSightingRow,
  isAuditProposalTreatment,
  type KnownAuditProposal,
} from "@/server/domain/audit-proposal";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { within } from "@/server/infrastructure/db/run-filters";
import {
  auditProposals,
  auditProposalSightings,
  audits,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";

// 「問題なし」で完了にした監査の履歴の理由と、ファクトリー側の指摘を記録して完了にした理由と、確認待ちに回した理由。値は domain が決める(`StatusChangeReason`)。
const AUDIT_CLEAN = "audit_clean";
const AUDIT_RECORDED = "audit_recorded";
const REPORTED = "reported";

// drizzle の bun:sqlite のトランザクションの引数の型。
type Transaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

// 新しい案の題に当たる案の番号を返す。扱いを問わず、題の鍵(`proposalTitleKey`)が同じ案があれば、その案に寄せ、なければ作る。
// 見送った案に寄せても、扱いは見送りのままで、新しい案を作らない。見送った直し方が、案として何度も立ち上がらないため。
// 鍵が同じ案が複数あれば、番号の小さいほうに寄せる。
function proposalOfTitle(
  tx: Transaction,
  input: {
    readonly title: string;
    readonly sighting: AuditSighting;
    readonly at: Date;
  },
): number {
  const key = proposalTitleKey(input.title);
  const same = tx
    .select({ number: auditProposals.number, title: auditProposals.title })
    .from(auditProposals)
    .orderBy(asc(auditProposals.number))
    .all()
    .find((row) => proposalTitleKey(row.title) === key);
  if (same !== undefined) return same.number;
  return tx
    .insert(auditProposals)
    .values({
      title: input.title,
      stage: input.sighting.stage,
      treatment: "open",
      createdAt: input.at,
    })
    .returning({ number: auditProposals.number })
    .get().number;
}

/**
 * 監査の項目の、指摘が改善の案に当たった記録を、書き直す。状態を移すのと同じトランザクションの中で呼ぶ。
 *
 * 項目の前の記録を、すべて消してから書く。案は、消さない。記録が0件になった案も残す。
 * 案の番号を、監査のエージェントも人も覚えているので、番号を変えず、同じ案を再び挙げられるようにするため。
 *
 * @param tx 状態を書いたトランザクション。
 * @param input `workItemId` は監査の項目。`at` は記録の時刻。`sightings` は書く記録。`unreadable` は、読めなかった指摘の数で、監査の行に書き直す。
 */
export function recordAuditSightings(
  tx: Transaction,
  input: {
    readonly workItemId: string;
    readonly at: Date;
    readonly sightings: readonly AuditSighting[];
    readonly unreadable: number;
  },
): void {
  tx.update(audits)
    .set({ unreadableProposalCount: input.unreadable })
    .where(eq(audits.workItemId, input.workItemId))
    .run();
  tx.delete(auditProposalSightings)
    .where(eq(auditProposalSightings.workItemId, input.workItemId))
    .run();
  for (const sighting of input.sightings) {
    tx.insert(auditProposalSightings)
      .values({
        workItemId: input.workItemId,
        findingIndex: sighting.index,
        proposalNumber:
          sighting.proposal.kind === "existing"
            ? sighting.proposal.number
            : proposalOfTitle(tx, {
                title: sighting.proposal.title,
                sighting,
                at: input.at,
              }),
        severity: sighting.severity,
        fixTarget: sighting.target,
        createdAt: input.at,
      })
      .run();
  }
}

// 保存した案の行の、決まった語の列を確かめる。合わなければ、行の番号を付けた例外にする。
function checkedProposal(row: {
  readonly number: number;
  readonly stage: string;
  readonly treatment: string;
}) {
  const { stage, treatment } = row;
  if (!isAuditPreventableStage(stage)) {
    throw new Error(
      `Invalid audit proposal row ${row.number}: stage invalid_value`,
    );
  }
  if (!isAuditProposalTreatment(treatment)) {
    throw new Error(
      `Invalid audit proposal row ${row.number}: treatment invalid_value`,
    );
  }
  return { stage, treatment };
}

/**
 * SQLite に保存する `AuditProposalStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 改善の案の台帳を読む ports。
 */
export function createSqliteAuditProposalStore(
  db: AppDatabase,
): AuditProposalStore {
  return {
    numbers() {
      return new Set(
        db
          .select({ number: auditProposals.number })
          .from(auditProposals)
          .all()
          .map((row) => row.number),
      );
    },

    known() {
      const seen = new Map(
        db
          .select({
            number: auditProposalSightings.proposalNumber,
            count: sql<number>`count(distinct ${auditProposalSightings.workItemId})`,
            lastAt: sql<number>`max(${auditProposalSightings.createdAt})`,
          })
          .from(auditProposalSightings)
          .groupBy(auditProposalSightings.proposalNumber)
          .all()
          .map((row) => [row.number, row]),
      );
      return db
        .select()
        .from(auditProposals)
        .all()
        .map((row): KnownAuditProposal => {
          const seenRow = seen.get(row.number);
          return {
            number: row.number,
            title: row.title,
            ...checkedProposal(row),
            count: seenRow?.count ?? 0,
            lastSeenAt: seenRow === undefined ? null : new Date(seenRow.lastAt),
            createdAt: row.createdAt,
          };
        });
    },

    read(period) {
      // drizzle は、1つの表だけの select では、列の名前から表の名前を外す。副問い合わせの中で、内側と外側の `work_item_id` を見分けられなくなるので、表の名前を直に書く。
      const changed = (reason: string) =>
        sql<number>`exists (select 1 from work_item_status_changes as c where c.work_item_id = audits.work_item_id and c.reason = ${reason})`;
      const counted = db
        .select({
          clean: changed(AUDIT_CLEAN),
          unreadable: audits.unreadableProposalCount,
          reported: changed(REPORTED),
          recorded: changed(AUDIT_RECORDED),
        })
        .from(audits)
        .where(within(audits.createdAt, period))
        .all();
      // 「問題なし」で完了にした監査は、その前に確認待ちを通っていても、問題なしと数える。
      const clean = counted.filter((row) => row.clean === 1).length;
      // 指摘ありは、確認待ちに回した監査と、ファクトリー側の指摘を記録して完了にした監査である。後者は、確認待ちを通らない。
      const found = counted.filter(
        (row) => row.clean !== 1 && (row.reported === 1 || row.recorded === 1),
      ).length;
      const rows = db
        .select({
          proposalNumber: auditProposalSightings.proposalNumber,
          title: auditProposals.title,
          stage: auditProposals.stage,
          treatment: auditProposals.treatment,
          workItemId: auditProposalSightings.workItemId,
          workItemNumber: workItems.number,
          repository: runs.repository,
          prNumber: runs.prNumber,
          severity: auditProposalSightings.severity,
          fixTarget: auditProposalSightings.fixTarget,
          at: auditProposalSightings.createdAt,
        })
        .from(auditProposalSightings)
        .innerJoin(
          auditProposals,
          eq(auditProposals.number, auditProposalSightings.proposalNumber),
        )
        .innerJoin(
          workItems,
          eq(workItems.id, auditProposalSightings.workItemId),
        )
        .leftJoin(
          audits,
          eq(audits.workItemId, auditProposalSightings.workItemId),
        )
        .leftJoin(runs, eq(runs.id, audits.runId))
        .where(within(auditProposalSightings.createdAt, period))
        .orderBy(
          asc(auditProposalSightings.createdAt),
          asc(auditProposalSightings.workItemId),
          asc(auditProposalSightings.findingIndex),
        )
        .all()
        .map((row): AuditSightingRow => {
          const { severity, fixTarget } = row;
          if (!isAuditSeverity(severity)) {
            throw new Error(
              `Invalid audit sighting row ${row.workItemId}: severity invalid_value`,
            );
          }
          if (!isAuditFixTarget(fixTarget)) {
            throw new Error(
              `Invalid audit sighting row ${row.workItemId}: fixTarget invalid_value`,
            );
          }
          return {
            proposalNumber: row.proposalNumber,
            title: row.title,
            ...checkedProposal({
              number: row.proposalNumber,
              stage: row.stage,
              treatment: row.treatment,
            }),
            workItemId: row.workItemId,
            workItemNumber: row.workItemNumber,
            pullRequest:
              row.repository === null || row.prNumber === null
                ? null
                : `${row.repository}#${row.prNumber}`,
            severity,
            fixTarget,
            at: row.at,
          };
        });
      return {
        audits: {
          total: counted.length,
          clean,
          found,
          unreadable: counted.reduce((sum, row) => sum + row.unreadable, 0),
        },
        rows,
      };
    },

    openCount() {
      // `read` と同じ結合で、案と項目が実在する記録だけを数える。一覧に出る案と、数が食い違わないようにするため。
      return db
        .selectDistinct({ number: auditProposals.number })
        .from(auditProposalSightings)
        .innerJoin(
          auditProposals,
          eq(auditProposals.number, auditProposalSightings.proposalNumber),
        )
        .innerJoin(
          workItems,
          eq(workItems.id, auditProposalSightings.workItemId),
        )
        .where(eq(auditProposals.treatment, "open"))
        .all().length;
    },

    setTreatment({ number, treatment }) {
      const current = db
        .select({ treatment: auditProposals.treatment })
        .from(auditProposals)
        .where(eq(auditProposals.number, number))
        .get();
      if (current === undefined) return false;
      if (current.treatment === treatment) return true;
      db.update(auditProposals)
        .set({ treatment })
        .where(eq(auditProposals.number, number))
        .run();
      return true;
    },
  };
}
