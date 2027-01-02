import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import {
  type AuditSighting,
  isAuditFixTarget,
  isAuditPreventableStage,
  isAuditSeverity,
  proposalTitleKey,
  readSeverity,
} from "@/server/domain/audit-attribution";
import type {
  AuditProposalFix,
  AuditProposalSource,
  AuditSightingPlace,
  AuditSightingRow,
  KnownAuditProposal,
} from "@/server/domain/audit-proposal";
import {
  type AuditProposalLinkedItem,
  type AuditProposalTreatment,
  isAfterFix,
  isAuditProposalTreatment,
  isDropped,
} from "@/server/domain/audit-proposal-standing";
import {
  isReviewAspect,
  type ReviewAspect,
} from "@/server/domain/review-aspect";
import { isWorkItemStatus } from "@/server/domain/work-item";
import { auditInScope } from "@/server/infrastructure/db/metrics-scope";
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

// 見送った案の扱い。値は domain が決める。
const DISMISSED: AuditProposalTreatment = "dismissed";

// 完了の状態。値は domain が決める(`WorkItemStatus`)。
const DONE = "done";

// drizzle の bun:sqlite のトランザクションの引数の型。
type Transaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

// 読むだけの相手。接続でも、トランザクションでもよい。
type Reader = Pick<AppDatabase, "select">;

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
 * 監査のタスクの、指摘が提案に当たった記録を、書き直す。状態を移すのと同じトランザクションの中で呼ぶ。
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

// 実行の行が持つ PR を、`owner/name#N` にする。実行が消えているか、PR を持たなければ null。
function pullRequestOf(row: {
  readonly repository: string | null;
  readonly prNumber: number | null;
}): string | null {
  return row.repository === null || row.prNumber === null
    ? null
    : `${row.repository}#${row.prNumber}`;
}

// 案ごとの、案を挙げた監査ごとの時刻。古い順。期間で絞らず、すべての記録から読む。同じ監査の2件は、1つにする。
function sightingTimes(db: AppDatabase): ReadonlyMap<number, readonly Date[]> {
  const times = new Map<number, Date[]>();
  const rows = db
    .select({
      number: auditProposalSightings.proposalNumber,
      at: sql<number>`max(${auditProposalSightings.createdAt})`.as("at"),
    })
    .from(auditProposalSightings)
    .groupBy(
      auditProposalSightings.proposalNumber,
      auditProposalSightings.workItemId,
    )
    .orderBy(sql`at`)
    .all();
  for (const { number, at } of rows) {
    const same = times.get(number);
    if (same === undefined) times.set(number, [new Date(at)]);
    else same.push(new Date(at));
  }
  return times;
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

// 案ごとの、いちばん新しく結んだタスク。中止か削除のタスクも返す。結んだ時刻が同じなら、番号の大きいタスクを選ぶ。
function newestItems(db: Reader): ReadonlyMap<number, AuditProposalLinkedItem> {
  const newest = new Map<number, AuditProposalLinkedItem>();
  const rows = db
    .select({
      proposalNumber: auditProposalWorkItems.proposalNumber,
      id: workItems.id,
      number: workItems.number,
      status: workItems.status,
      finishedAt: workItems.finishedAt,
      deletedAt: workItems.deletedAt,
    })
    .from(auditProposalWorkItems)
    .innerJoin(workItems, eq(workItems.id, auditProposalWorkItems.workItemId))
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
      id: row.id,
      number: row.number,
      status,
      finishedAt: row.finishedAt,
      deleted: row.deletedAt !== null,
    });
  }
  return newest;
}

// 案ごとの、案を挙げた指摘。期間で絞らず、すべての記録から読む。監査のタスクと、見直した PR も引く。
function sightingPlaces(
  db: Reader,
): ReadonlyMap<number, readonly AuditSightingPlace[]> {
  const places = new Map<number, AuditSightingPlace[]>();
  const rows = db
    .select({
      proposalNumber: auditProposalSightings.proposalNumber,
      workItemId: auditProposalSightings.workItemId,
      workItemNumber: workItems.number,
      repository: runs.repository,
      prNumber: runs.prNumber,
      startedAt: runs.startedAt,
      findingIndex: auditProposalSightings.findingIndex,
      severity: auditProposalSightings.severity,
      at: auditProposalSightings.createdAt,
    })
    .from(auditProposalSightings)
    .innerJoin(workItems, eq(workItems.id, auditProposalSightings.workItemId))
    .leftJoin(audits, eq(audits.workItemId, auditProposalSightings.workItemId))
    .leftJoin(runs, eq(runs.id, audits.runId))
    .orderBy(
      asc(auditProposalSightings.createdAt),
      asc(auditProposalSightings.workItemId),
      asc(auditProposalSightings.findingIndex),
    )
    .all();
  for (const row of rows) {
    const { severity } = row;
    if (!isAuditSeverity(severity)) {
      throw new Error(
        `Invalid audit sighting row ${row.workItemId}: severity invalid_value`,
      );
    }
    const place: AuditSightingPlace = {
      workItemId: row.workItemId,
      workItemNumber: row.workItemNumber,
      pullRequest: pullRequestOf(row),
      startedAt: row.startedAt,
      findingIndex: row.findingIndex,
      severity,
      at: row.at,
    };
    const same = places.get(row.proposalNumber);
    if (same === undefined) places.set(row.proposalNumber, [place]);
    else same.push(place);
  }
  return places;
}

/**
 * 完全に消すタスクの、提案との結びを消す。消えるタスクから決めていた案の状態が変わらないよう、先に結果を案の側へ写す。
 * タスクを消すのと同じトランザクションの中で、実行を消す前に呼ぶ。見直した作業の始まりを、実行から読むためである。
 *
 * 案の状態は、いちばん新しく結んだタスクから決まるので、写すのも、そのタスクが消えるときだけである。
 * 人がやめたタスクなら、案を見送りにする。写さないと、案がまたタスクになる。
 * 完了したタスクなら、直す前に始めた作業の記録を消す。残すと、直した分まで数えて、案がまたタスクになる。
 *
 * @param tx タスクを消すトランザクション。
 * @param itemIds 完全に消すタスクの ID。
 */
export function settleProposalsOfItems(
  tx: Transaction,
  itemIds: readonly string[],
): void {
  const leaving = new Set(itemIds);
  const places = sightingPlaces(tx);
  for (const [number, item] of newestItems(tx)) {
    if (!leaving.has(item.id)) continue;
    if (isDropped(item)) {
      tx.update(auditProposals)
        .set({ treatment: DISMISSED })
        .where(eq(auditProposals.number, number))
        .run();
      continue;
    }
    const settled = (places.get(number) ?? []).filter(
      (place) => !isAfterFix(item, place),
    );
    for (const { workItemId, findingIndex } of settled) {
      tx.delete(auditProposalSightings)
        .where(
          and(
            eq(auditProposalSightings.workItemId, workItemId),
            eq(auditProposalSightings.findingIndex, findingIndex),
          ),
        )
        .run();
    }
  }
  tx.delete(auditProposalWorkItems)
    .where(inArray(auditProposalWorkItems.workItemId, [...itemIds]))
    .run();
}

/**
 * SQLite に保存する `AuditProposalStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 提案の台帳を読む ports。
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
      const seen = sightingTimes(db);
      const aspects = proposalAspects(db);
      return db
        .select()
        .from(auditProposals)
        .all()
        .map((row): KnownAuditProposal => {
          const times = seen.get(row.number) ?? [];
          return {
            number: row.number,
            title: row.title,
            stage: checkedProposal(row).stage,
            aspect: aspects.get(row.number) ?? null,
            count: times.length,
            lastSeenAt: times.at(-1) ?? null,
            createdAt: row.createdAt,
          };
        });
    },

    read(period, scope = {}) {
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
        .where(
          and(
            within(audits.createdAt, period),
            auditInScope(audits.workItemId, scope),
          ),
        )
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
          workItems,
          eq(workItems.id, auditProposalSightings.workItemId),
        )
        .leftJoin(
          audits,
          eq(audits.workItemId, auditProposalSightings.workItemId),
        )
        .leftJoin(runs, eq(runs.id, audits.runId))
        .where(
          and(
            within(auditProposalSightings.createdAt, period),
            auditInScope(auditProposalSightings.workItemId, scope),
          ),
        )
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
            workItemId: row.workItemId,
            workItemNumber: row.workItemNumber,
            pullRequest: pullRequestOf(row),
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

    sources() {
      const items = newestItems(db);
      const places = sightingPlaces(db);
      return db
        .select()
        .from(auditProposals)
        .orderBy(asc(auditProposals.number))
        .all()
        .map((row): AuditProposalSource => ({
          number: row.number,
          title: row.title,
          ...checkedProposal(row),
          workItem: items.get(row.number) ?? null,
          sightings: places.get(row.number) ?? [],
        }));
    },

    fixes(number) {
      // PR を持つ最新の実行の PR が、直した PR である。
      const pullRequests = db
        .select({
          workItemId: runs.workItemId,
          repository: runs.repository,
          prNumber: runs.prNumber,
        })
        .from(runs)
        .innerJoin(
          auditProposalWorkItems,
          eq(auditProposalWorkItems.workItemId, runs.workItemId),
        )
        .where(
          and(
            eq(auditProposalWorkItems.proposalNumber, number),
            isNotNull(runs.prNumber),
          ),
        )
        .orderBy(asc(runs.startedAt), asc(runs.attempt))
        .all();
      const newest = new Map(
        pullRequests.map(
          (row) => [row.workItemId, pullRequestOf(row)] as const,
        ),
      );
      return db
        .select({ id: workItems.id, number: workItems.number })
        .from(auditProposalWorkItems)
        .innerJoin(
          workItems,
          eq(workItems.id, auditProposalWorkItems.workItemId),
        )
        .where(
          and(
            eq(auditProposalWorkItems.proposalNumber, number),
            eq(workItems.status, DONE),
          ),
        )
        .orderBy(desc(auditProposalWorkItems.createdAt), desc(workItems.number))
        .all()
        .map((row): AuditProposalFix => ({
          workItemNumber: row.number,
          pullRequest: newest.get(row.id) ?? null,
        }));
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
  };
}
