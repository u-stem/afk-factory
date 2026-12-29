import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";

import type { MergedAuditStore } from "@/server/application/ports/merged-audit-store";
import type { FindingAnswer } from "@/server/application/ports/pull-request-review-store";
import { auditPrePrReviews } from "@/server/domain/audit-pre-pr-review";
import type { AuditReviewFinding } from "@/server/domain/audit-review-findings";
import { entryKindsAnswering } from "@/server/domain/change-request";
import {
  AUDIT_BASES,
  AUDIT_SAMPLE_WINDOW_MS,
  type AuditCandidate,
  highestRisk,
  mayAudit,
} from "@/server/domain/merged-audit";
import { isPostMergeCi } from "@/server/domain/post-merge";
import { isHandoffOutcome } from "@/server/domain/review-handoff";
import type { RiskAssessment } from "@/server/domain/risk-tier";
import { isRevision } from "@/server/domain/run";
import { FINISHED_WORK_ITEM_STATUSES } from "@/server/domain/work-item";
import { parseStoredChangeSummary } from "@/server/infrastructure/change-summary";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  audits,
  changeRequestEntries,
  changeRequests,
  githubPullRequests,
  pullRequestReviews,
  reviewHandoffs,
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqlitePrePrReviewRepository } from "@/server/infrastructure/db/sqlite-pre-pr-review-repository";
import {
  fixAnswersOf,
  isCarriableReview,
  REVIEW_READS_COLUMNS,
} from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { insertWorkItem } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { parseStoredReviewReport } from "@/server/infrastructure/review-report";
import { parseStoredRisk } from "@/server/infrastructure/risk-assessment";

// マージを取り込んだ履歴の理由。値は domain が決める(`StatusChangeReason`)。
const PR_MERGED = "pr_merged";

// 監査のタスクの、追加元。値は domain が決める(`WorkItemSource`)。
const AUDIT = "audit";

// 抜き取りの監査を足した理由。値は domain が決める(`AuditBasis`)。
const SAMPLE = "sample";

// 指摘を、元のタスクの修正に渡した判断。値は domain が決める(`HandoffOutcome`)。
const HANDED_OFF = "handed_off";

// ある時刻より後に足した、抜き取りの監査の数。足した理由が、決めた値にない行があれば、行の ID を付けた例外を投げる(CHECK を付けないため)。
// 抜き取りでない行は、数えない。理由を読めない行は、抜き取りかを決められないので、黙って飛ばさない。
function countSampledAfter(
  reader: Pick<AppDatabase, "select">,
  sinceMs: number,
): number {
  const unknown = reader
    .select({ workItemId: audits.workItemId })
    .from(audits)
    .where(notInArray(audits.basis, [...AUDIT_BASES]))
    .limit(1)
    .get();
  if (unknown !== undefined) {
    throw new Error(
      `Invalid audit row ${unknown.workItemId}: basis invalid_value`,
    );
  }
  return reader
    .select({ total: count() })
    .from(audits)
    .where(
      and(eq(audits.basis, SAMPLE), gt(audits.createdAt, new Date(sinceMs))),
    )
    .all()
    .reduce((sum, row) => sum + row.total, 0);
}

// 保存した危険度を、判定にする。読み戻せない値は、記録がないものとして扱う(危険度は記録するだけで、ファクトリーの動きを決めないため)。
function readRisk(
  tier: string | null,
  reasons: string | null,
): RiskAssessment | null {
  const stored = parseStoredRisk(tier, reasons);
  return stored.kind === "risk" ? stored.risk : null;
}

// 監査するかを決めるのに読む、実行が記録した変更の列。
const CHANGE_COLUMNS = {
  riskTier: runs.riskTier,
  riskReasons: runs.riskReasons,
  changeSummary: runs.changeSummary,
};

type RecordedChange = Pick<AuditCandidate, "risk" | "productionLines">;

// 1つの実行の記録から、危険度と、本体のコードで変わった行の数を読む。読み戻せない要約は、危険度と同じく、記録がないものとして扱う。
function readChange(row: {
  readonly riskTier: string | null;
  readonly riskReasons: string | null;
  readonly changeSummary: string | null;
}): RecordedChange {
  const stored = parseStoredChangeSummary(row.changeSummary);
  return {
    risk: readRisk(row.riskTier, row.riskReasons),
    productionLines:
      stored.kind === "summary" ? stored.summary.productionLines : null,
  };
}

// 記録のある数のうち、いちばん多いもの。1つもなければ null。
function mostLines(counts: readonly (number | null)[]): number | null {
  return counts.reduce(
    (most, lines) =>
      most === null || (lines !== null && lines > most) ? lines : most,
    null,
  );
}

// 人が頼んだ中身(`isCountedAsHumanRequest`)を、1件でも持つ依頼かを問う条件。値は束縛して渡す。
function hasHumanEntry(): SQL {
  const list = sql.join(
    entryKindsAnswering("isCountedAsHumanRequest").map((kind) => sql`${kind}`),
    sql`, `,
  );
  return sql`exists (select 1 from ${changeRequestEntries} where ${changeRequestEntries.changeRequestId} = ${changeRequests.id} and ${changeRequestEntries.kind} in (${list}))`;
}

/**
 * SQLite に保存する `MergedAuditStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 監査の対象と記録の保存先。
 */
export function createSqliteMergedAuditStore(
  db: AppDatabase,
): MergedAuditStore {
  const prePrReviews = createSqlitePrePrReviewRepository(db);
  // PR を作った実行ごとに、その PR への修正の実行の、危険度と行の数を読む。
  function revisionChanges(
    runIds: readonly string[],
  ): ReadonlyMap<string, RecordedChange[]> {
    const grouped = new Map<string, RecordedChange[]>();
    // 空の `IN ()` は書けないので、読まずに返す。
    if (runIds.length === 0) return grouped;
    const rows = db
      .select({ originRunId: runs.originRunId, ...CHANGE_COLUMNS })
      .from(runs)
      .where(inArray(runs.originRunId, [...runIds]))
      .all();
    for (const row of rows.filter(isRevision)) {
      grouped.set(row.originRunId, [
        ...(grouped.get(row.originRunId) ?? []),
        readChange(row),
      ]);
    }
    return grouped;
  }

  // この PR を読んだレビューの実行の、報告の指摘の中身と、記録から分かる扱いを読む。
  // PR は、リポジトリの表記(大文字と小文字を区別しない)と番号で指す。レビューの回は、報告を持つレビューだけを、古い順に、1回目から数える(報告のないレビューと、読み戻せない報告は数えない)。
  // 報告は、指摘の中身と位置を持つ。判断の記録(`review_handoffs`)が、渡したか、渡さなかった理由を持つ。
  // 渡した指摘への修正の実行の答えは、指摘の依頼の中身(`review_finding_handoffs`)から読む。
  function readReviewFindings(candidate: {
    readonly repository: string;
    readonly prNumber: number;
  }): {
    findings: AuditReviewFinding[];
    unreadableReportCount: number;
    withheldReportCount: number;
  } {
    const rows = db
      .select({
        runId: pullRequestReviews.runId,
        report: runs.reviewReport,
        outcome: reviewHandoffs.outcome,
        mode: pullRequestReviews.mode,
        ...REVIEW_READS_COLUMNS,
      })
      .from(pullRequestReviews)
      .innerJoin(
        githubPullRequests,
        eq(githubPullRequests.githubNodeId, pullRequestReviews.githubNodeId),
      )
      .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
      .leftJoin(
        reviewHandoffs,
        eq(reviewHandoffs.runId, pullRequestReviews.runId),
      )
      .where(
        and(
          sql`lower(${githubPullRequests.repositoryFullName}) = ${candidate.repository.toLowerCase()}`,
          eq(githubPullRequests.number, candidate.prNumber),
        ),
      )
      .orderBy(asc(pullRequestReviews.createdAt), asc(pullRequestReviews.id))
      .all();
    const findings: AuditReviewFinding[] = [];
    let unreadableReportCount = 0;
    let withheldReportCount = 0;
    let round = 0;
    rows.forEach((row) => {
      const stored = parseStoredReviewReport(row.report);
      if (stored.kind === "unreadable") unreadableReportCount += 1;
      if (stored.kind !== "report") return;
      round += 1;
      // 監査の頼みは、後の実行に渡す。回には数え、指摘の文は載せない。
      if (!isCarriableReview(row)) {
        withheldReportCount += 1;
        return;
      }
      // 判断は DB では検査しない文字列なので、読み戻すときに確かめる。
      if (row.outcome !== null && !isHandoffOutcome(row.outcome)) {
        throw new Error(
          `Invalid review handoff row ${row.runId}: outcome invalid_value`,
        );
      }
      const outcome = row.outcome;
      const answers: ReadonlyMap<number, FindingAnswer> =
        outcome === HANDED_OFF ? fixAnswersOf(db, row.runId) : new Map();
      stored.report.findings.forEach((finding, index) => {
        findings.push({
          review: "pull_request",
          round,
          index,
          label: finding.label,
          depth: finding.depth,
          path: finding.path,
          line: finding.line,
          title: finding.title,
          body: finding.body,
          handling:
            outcome === null
              ? { kind: "unrecorded" }
              : outcome === HANDED_OFF
                ? { kind: "handed_off", reply: answers.get(index) ?? null }
                : { kind: "not_handed_off", reason: outcome },
        });
      });
    });
    return { findings, unreadableReportCount, withheldReportCount };
  }

  // この PR に属する、PR 前のレビューと、その指摘の直しの記録を読む。
  // PR 前のレビューは、PR を作る前の、公開の段階で行うので、PR を作った実行のものだけが、この PR に属する。修正の実行は、公開の段階を通らず、記録を持たない。
  // ただし、入力待ちから続けた実行は、止まった実行と作業のフォルダとブランチを共有する。連なりの最初の実行から数えて、同じ連なりの実行の記録も、この PR の記録として読む。
  // 1つの実行は、検証済みのコミットごとに1件の記録を持つので、複数あるときは、記録した時刻の古い順に並ぶ(`auditPrePrReviews`)。
  function readPrePrAudit(candidate: {
    readonly runId: string;
    readonly continuesRunId: string | null;
  }): ReturnType<typeof auditPrePrReviews> {
    const owner = candidate.continuesRunId ?? candidate.runId;
    const chain = db
      .select({ id: runs.id })
      .from(runs)
      .where(or(eq(runs.id, owner), eq(runs.continuesRunId, owner)))
      .orderBy(asc(runs.startedAt), asc(runs.id))
      .all();
    return auditPrePrReviews({
      reviews: chain.flatMap(({ id }) => prePrReviews.listByRun(id)),
      fixes: chain.flatMap(({ id }) => prePrReviews.listFixesByRun(id)),
    });
  }

  // 見直す対象の条件(`MergedAuditStore.listCandidates` の条件のうち、期間と監査済みかを除く)に、`filters` を足して読む。
  function readCandidates(...filters: SQL[]): AuditCandidate[] {
    const rows = db
      .select({
        runId: runs.id,
        workItemId: runs.workItemId,
        repository: runs.repository,
        // 条件で NULL を除くので、NULL でない値として読む。
        prNumber: sql<number>`${runs.prNumber}`,
        prUrl: runs.prUrl,
        mergeCommitSha: sql<string>`${runs.mergeCommitSha}`,
        mergedAt: workItemStatusChanges.changedAt,
        ...CHANGE_COLUMNS,
      })
      .from(runs)
      .innerJoin(
        workItemStatusChanges,
        and(
          eq(workItemStatusChanges.runId, runs.id),
          eq(workItemStatusChanges.reason, PR_MERGED),
        ),
      )
      .innerJoin(workItems, eq(workItems.id, runs.workItemId))
      .where(
        and(
          // マージのコミットの CI を待っている間は、見直さない。CI の結果が決まってから、完了したタスクを見直す。
          eq(workItems.status, "done"),
          isNotNull(runs.mergeCommitSha),
          isNotNull(runs.prNumber),
          ...filters,
        ),
      )
      .orderBy(desc(workItemStatusChanges.changedAt), runs.id)
      .all();
    // 同じ実行に、マージの履歴が2行あっても、1つとして返す。
    const unique = [...new Map(rows.map((row) => [row.runId, row])).values()];
    const revisions = revisionChanges(unique.map((row) => row.runId));
    return unique.map(
      ({ riskTier, riskReasons, changeSummary, ...row }): AuditCandidate => {
        const changes = [
          readChange({ riskTier, riskReasons, changeSummary }),
          ...(revisions.get(row.runId) ?? []),
        ];
        return {
          ...row,
          risk: highestRisk(changes.map(({ risk }) => risk)),
          productionLines: mostLines(
            changes.map(({ productionLines }) => productionLines),
          ),
        };
      },
    );
  }

  return {
    listCandidates(sinceMs) {
      return readCandidates(
        gte(workItemStatusChanges.changedAt, new Date(sinceMs)),
        sql`not exists (select 1 from ${audits} where ${audits.runId} = ${runs.id})`,
      );
    },

    findCandidate(runId) {
      // 監査の行を先に読む。マージされた PR でなくなっていても、足した監査は、足したものとして答える。
      const audited = db
        .select({ workItemId: audits.workItemId })
        .from(audits)
        .where(eq(audits.runId, runId))
        .get();
      if (audited !== undefined) {
        return { kind: "audited", workItemId: audited.workItemId };
      }
      const [candidate] = readCandidates(eq(runs.id, runId));
      return candidate === undefined
        ? { kind: "not_merged" }
        : { kind: "candidate", candidate };
    },

    findAudited(auditWorkItemId) {
      const row = db
        .select({
          workItemId: runs.workItemId,
          repository: runs.repository,
          number: runs.prNumber,
          url: runs.prUrl,
        })
        .from(audits)
        .innerJoin(runs, eq(runs.id, audits.runId))
        .where(eq(audits.workItemId, auditWorkItemId))
        .get();
      if (row === undefined) return undefined;
      const { workItemId, repository, number, url } = row;
      return {
        workItemId,
        pullRequest:
          number === null || url === null ? null : { repository, number, url },
      };
    },

    findAuditedMergeCommit(auditWorkItemId) {
      return db
        .select({ sha: audits.mergeCommitSha })
        .from(audits)
        .where(eq(audits.workItemId, auditWorkItemId))
        .get()?.sha;
    },

    readEvidence(candidate) {
      const item = db
        .select({ title: workItems.title, description: workItems.description })
        .from(workItems)
        .where(eq(workItems.id, candidate.workItemId))
        .get();
      const run = db
        .select({
          humanCommitCount: runs.humanCommitCount,
          postMergeCi: runs.postMergeCi,
          continuesRunId: runs.continuesRunId,
        })
        .from(runs)
        .where(eq(runs.id, candidate.runId))
        .get();
      if (item === undefined || run === undefined) return undefined;
      // 結果は DB では検査しない文字列なので、読み戻すときに確かめる。
      if (run.postMergeCi !== null && !isPostMergeCi(run.postMergeCi)) {
        throw new Error(
          `Invalid run row ${candidate.runId}: postMergeCi invalid_value`,
        );
      }
      // この PR を読んだレビューの実行の、判断を数える。PR は、リポジトリの表記(大文字と小文字を区別しない)と番号で指す。
      // 集計は常に1行を返す。
      const reviews = db
        .select({
          findings: sql<number>`coalesce(sum(${reviewHandoffs.findingCount}), 0)`,
          handoffs: sql<number>`coalesce(sum(case when ${reviewHandoffs.outcome} = ${HANDED_OFF} then 1 else 0 end), 0)`,
        })
        .from(reviewHandoffs)
        .innerJoin(
          pullRequestReviews,
          eq(pullRequestReviews.runId, reviewHandoffs.runId),
        )
        .innerJoin(
          githubPullRequests,
          eq(githubPullRequests.githubNodeId, pullRequestReviews.githubNodeId),
        )
        .where(
          and(
            sql`lower(${githubPullRequests.repositoryFullName}) = ${candidate.repository.toLowerCase()}`,
            eq(githubPullRequests.number, candidate.prNumber),
          ),
        )
        .all();
      // 人が頼んで、修正の実行を始めた依頼を数える。ファクトリーが自分で並べた依頼は数えない。
      const requests = db
        .select({ total: count() })
        .from(changeRequests)
        .where(
          and(
            eq(changeRequests.originRunId, candidate.runId),
            isNotNull(changeRequests.runId),
            hasHumanEntry(),
          ),
        )
        .all();
      const reviewed = readReviewFindings(candidate);
      const prePr = readPrePrAudit({
        runId: candidate.runId,
        continuesRunId: run.continuesRunId,
      });
      return {
        originalTitle: item.title,
        originalDescription: item.description,
        reviewFindingCount: reviews.reduce((sum, row) => sum + row.findings, 0),
        reviewHandoffCount: reviews.reduce((sum, row) => sum + row.handoffs, 0),
        prePrReviews: prePr.reviews,
        reviewFindings: [...reviewed.findings, ...prePr.findings],
        unreadableReviewReportCount: reviewed.unreadableReportCount,
        withheldReviewReportCount: reviewed.withheldReportCount,
        humanCommitCount: run.humanCommitCount,
        changeRequestCount: requests.reduce((sum, row) => sum + row.total, 0),
        postMergeCi: run.postMergeCi,
      };
    },

    countSampledAfter(sinceMs) {
      return countSampledAfter(db, sinceMs);
    },

    add({ item, audit }) {
      // タスクと記録は、1つのトランザクションで書く。記録のない監査のタスクが残ると、抜き取りの1日の数と、同じ PR を2度見ないことの確かめが、効かなくなるため。
      // IMMEDIATE で始める理由は、sqlite-work-item-repository.ts の `move` と同じ。
      // 同じ実行の監査の有無と、終わっていない監査の数と、1日の間に足した抜き取りの数は、書く前に、同じトランザクションの中で読み直す。読んでから書くまでの間に、別の書き込みが入っても、上限を超えず、同じ PR の監査が2つにならないため。
      return db.transaction(
        (tx) => {
          const already = tx
            .select({ workItemId: audits.workItemId })
            .from(audits)
            .where(eq(audits.runId, audit.runId))
            .get();
          if (already !== undefined) return false;
          const open = tx
            .select({ total: count() })
            .from(workItems)
            .where(
              and(
                eq(workItems.source, AUDIT),
                isNull(workItems.deletedAt),
                notInArray(workItems.status, [...FINISHED_WORK_ITEM_STATUSES]),
              ),
            )
            .all()
            .reduce((sum, row) => sum + row.total, 0);
          if (
            !mayAudit(audit.reason, {
              openCount: open,
              sampledCount: countSampledAfter(
                tx,
                item.createdAt.getTime() - AUDIT_SAMPLE_WINDOW_MS,
              ),
            })
          ) {
            return false;
          }
          insertWorkItem(tx, item);
          tx.insert(audits)
            .values({
              workItemId: item.id,
              runId: audit.runId,
              mergeCommitSha: audit.mergeCommitSha,
              createdAt: item.createdAt,
              basis: audit.reason.basis,
            })
            .run();
          return true;
        },
        { behavior: "immediate" },
      );
    },
  };
}
