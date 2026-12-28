import { and, asc, desc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";

import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import {
  type AuditSighting,
  isAuditFixTarget,
  isAuditPreventableStage,
  isAuditSeverity,
  proposalTitleKey,
  readSeverity,
} from "@/server/domain/audit-attribution";
import {
  type AuditProposalLink,
  type AuditSightingRow,
  isAuditProposalTreatment,
  isFixedProposal,
  type KnownAuditProposal,
} from "@/server/domain/audit-proposal";
import type { AuditDraftSighting } from "@/server/domain/audit-proposal-draft";
import {
  isReviewAspect,
  type ReviewAspect,
} from "@/server/domain/review-aspect";
import { isWorkItemStatus } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { within } from "@/server/infrastructure/db/run-filters";
import {
  auditProposals,
  auditProposalSightings,
  auditProposalWorkItems,
  audits,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";
import { parseStoredReport } from "@/server/infrastructure/investigation-report";

// 「問題なし」で完了にした監査の履歴の理由と、ファクトリー側の指摘を記録して完了にした理由と、確認待ちに回した理由。値は domain が決める(`StatusChangeReason`)。
const AUDIT_CLEAN = "audit_clean";
const AUDIT_RECORDED = "audit_recorded";
const REPORTED = "reported";

// 中止の状態。値は domain が決める(`WorkItemStatus`)。
const CANCELED = "canceled";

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
 * 監査のタスクの、指摘が改善案に当たった記録を、書き直す。状態を移すのと同じトランザクションの中で呼ぶ。
 *
 * タスクの前の記録を、すべて消してから書く。案は、消さない。記録が0件になった案も残す。
 * 案の番号を、監査のエージェントも人も覚えているので、番号を変えず、同じ案を再び挙げられるようにするため。
 *
 * @param tx 状態を書いたトランザクション。
 * @param input `workItemId` は監査のタスク。`at` は記録の時刻。`sightings` は書く記録。`unreadable` は、読めなかった指摘の数で、監査の行に書き直す。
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
        aspect: sighting.aspect,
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

// 結んだタスクが、生きている条件。削除の印がなく、中止でないこと。値は domain が決める(`WorkItemStatus`)。
const LIVE_WORK_ITEM = and(
  isNull(workItems.deletedAt),
  ne(workItems.status, CANCELED),
);

/**
 * 案に、生きているタスクが結んであるかを答える。
 *
 * 生きているとは、`read` の `links` と同じ意味である。案の行が、タスクへのリンクを出す条件と同じ。
 *
 * @param source 接続か、トランザクション。
 * @param proposalNumber 案の番号。
 */
export function hasLiveWorkItem(
  source: Pick<AppDatabase, "select">,
  proposalNumber: number,
): boolean {
  return (
    source
      .select({ id: workItems.id })
      .from(auditProposalWorkItems)
      .innerJoin(workItems, eq(workItems.id, auditProposalWorkItems.workItemId))
      .where(
        and(
          eq(auditProposalWorkItems.proposalNumber, proposalNumber),
          LIVE_WORK_ITEM,
        ),
      )
      .limit(1)
      .get() !== undefined
  );
}

// 案ごとの、挙がった回数と、最後に挙がった時刻。期間で絞らず、すべての記録から数える。
// 回数は、案を挙げた監査の数(同じ監査の2件は1つ)である。
// `known()` の最後の時刻と、再発の決まりが読む最後の時刻(`liveLinks`)は、この関数だけから得る。2つが食い違わないため。
function sightingTotals(
  db: AppDatabase,
): ReadonlyMap<number, { readonly count: number; readonly lastSeenAt: Date }> {
  return new Map(
    db
      .select({
        number: auditProposalSightings.proposalNumber,
        count: sql<number>`count(distinct ${auditProposalSightings.workItemId})`,
        lastAt: sql<number>`max(${auditProposalSightings.createdAt})`,
      })
      .from(auditProposalSightings)
      .groupBy(auditProposalSightings.proposalNumber)
      .all()
      .map((row) => [
        row.number,
        { count: row.count, lastSeenAt: new Date(row.lastAt) },
      ]),
  );
}

// 案ごとの観点。いちばん多くの監査が答えたもので、同じ数なら、後に挙がったもの。観点の記録がない案は、入れない。
function proposalAspects(db: AppDatabase): ReadonlyMap<number, ReviewAspect> {
  const aspects = new Map<number, ReviewAspect>();
  const rows = db
    .select({
      number: auditProposalSightings.proposalNumber,
      aspect: auditProposalSightings.aspect,
    })
    .from(auditProposalSightings)
    .where(isNotNull(auditProposalSightings.aspect))
    .groupBy(
      auditProposalSightings.proposalNumber,
      auditProposalSightings.aspect,
    )
    .orderBy(
      sql`count(distinct ${auditProposalSightings.workItemId}) desc`,
      sql`max(${auditProposalSightings.createdAt}) desc`,
      asc(auditProposalSightings.aspect),
    )
    .all();
  for (const { number, aspect } of rows) {
    if (aspects.has(number)) continue;
    if (aspect === null || !isReviewAspect(aspect)) {
      throw new Error(
        `Invalid audit sighting row of proposal ${number}: aspect invalid_value`,
      );
    }
    aspects.set(number, aspect);
  }
  return aspects;
}

// 案ごとに、結んだ、生きているタスクのうち、いちばん新しく結んだ1件を返す。
// 案を最後に挙げた時刻は、期間で絞らず、すべての記録から選ぶ。
// 生きているとは、削除の印がなく、中止でないこと。結んだ時刻が同じなら、番号の大きいタスクを選ぶ。
function liveLinks(db: AppDatabase): readonly AuditProposalLink[] {
  const newest = new Map<number, AuditProposalLink>();
  const seen = sightingTotals(db);
  const rows = db
    .select({
      proposalNumber: auditProposalWorkItems.proposalNumber,
      id: workItems.id,
      number: workItems.number,
      status: workItems.status,
      finishedAt: workItems.finishedAt,
    })
    .from(auditProposalWorkItems)
    .innerJoin(workItems, eq(workItems.id, auditProposalWorkItems.workItemId))
    .where(LIVE_WORK_ITEM)
    .orderBy(desc(auditProposalWorkItems.createdAt), desc(workItems.number))
    .all();
  for (const row of rows) {
    if (newest.has(row.proposalNumber)) continue;
    const { status } = row;
    if (!isWorkItemStatus(status)) {
      throw new Error(
        `Invalid audit proposal link row ${row.id}: status invalid_value`,
      );
    }
    newest.set(row.proposalNumber, {
      proposalNumber: row.proposalNumber,
      workItem: {
        id: row.id,
        number: row.number,
        status,
        finishedAt: row.finishedAt,
      },
      lastSeenAt: seen.get(row.proposalNumber)?.lastSeenAt ?? null,
    });
  }
  return [...newest.values()];
}

/**
 * SQLite に保存する `AuditProposalStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 改善案の台帳を読む ports。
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
      const seen = sightingTotals(db);
      const aspects = proposalAspects(db);
      const links = liveLinks(db);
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
            aspect: aspects.get(row.number) ?? null,
            count: seenRow?.count ?? 0,
            lastSeenAt: seenRow?.lastSeenAt ?? null,
            createdAt: row.createdAt,
            fixed: isFixedProposal(
              links.find((link) => link.proposalNumber === row.number),
            ),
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
        links: liveLinks(db),
      };
    },

    draftSource(number) {
      const proposal = db
        .select()
        .from(auditProposals)
        .where(eq(auditProposals.number, number))
        .get();
      if (proposal === undefined) return undefined;
      // `read` と同じ結合で、監査のタスクと見直した PR を引く。
      const sightings = db
        .select({
          workItemId: auditProposalSightings.workItemId,
          workItemNumber: workItems.number,
          repository: runs.repository,
          prNumber: runs.prNumber,
          findingIndex: auditProposalSightings.findingIndex,
          severity: auditProposalSightings.severity,
          at: auditProposalSightings.createdAt,
        })
        .from(auditProposalSightings)
        .innerJoin(
          workItems,
          eq(workItems.id, auditProposalSightings.workItemId),
        )
        .leftJoin(
          audits,
          eq(audits.workItemId, auditProposalSightings.workItemId),
        )
        .leftJoin(runs, eq(runs.id, audits.runId))
        .where(eq(auditProposalSightings.proposalNumber, number))
        .orderBy(
          asc(auditProposalSightings.createdAt),
          asc(auditProposalSightings.workItemId),
          asc(auditProposalSightings.findingIndex),
        )
        .all()
        .map((row): AuditDraftSighting => {
          const { severity } = row;
          if (!isAuditSeverity(severity)) {
            throw new Error(
              `Invalid audit sighting row ${row.workItemId}: severity invalid_value`,
            );
          }
          return {
            workItemId: row.workItemId,
            workItemNumber: row.workItemNumber,
            pullRequest:
              row.repository === null || row.prNumber === null
                ? null
                : `${row.repository}#${row.prNumber}`,
            findingIndex: row.findingIndex,
            severity,
            at: row.at,
          };
        });
      return {
        number: proposal.number,
        title: proposal.title,
        ...checkedProposal(proposal),
        sightings,
      };
    },

    findingTexts(refs) {
      // 監査のタスクごとに、報告を1回だけ読む。
      const reports = new Map<string, ReturnType<typeof parseStoredReport>>();
      return refs.map((ref) => {
        let stored = reports.get(ref.workItemId);
        if (stored === undefined) {
          // 報告を持つ最新の実行の報告が、指摘の記録を書き直した報告である。
          const run = db
            .select({ report: runs.report })
            .from(runs)
            .where(
              and(eq(runs.workItemId, ref.workItemId), isNotNull(runs.report)),
            )
            .orderBy(desc(runs.startedAt), desc(runs.attempt))
            .limit(1)
            .get();
          stored = parseStoredReport(run?.report ?? null);
          reports.set(ref.workItemId, stored);
        }
        if (stored.kind !== "report") return undefined;
        const finding = stored.report.findings[ref.findingIndex];
        // 位置の指摘が、記録した重さの指摘でなければ、報告が書き直されて、位置が動いている。別の指摘を引用しない。
        if (
          finding === undefined ||
          readSeverity(finding.title) !== ref.severity
        ) {
          return undefined;
        }
        return { title: finding.title, body: finding.body };
      });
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
