import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  not,
  notExists,
  notInArray,
  or,
  type SQL,
  sql,
  sum,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import type { MetricsSource } from "@/server/application/ports/metrics-source";
import {
  auditFindingAspectOf,
  auditFindingStageOf,
} from "@/server/domain/audit-attribution";
import {
  entryKindsAnswering,
  FINDING_ENTRY_KINDS,
} from "@/server/domain/change-request";
import type { ChangeSummary } from "@/server/domain/change-summary";
import type { FindingEntryFacts } from "@/server/domain/finding-fix-status";
import {
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENTS,
} from "@/server/domain/gate-document";
import {
  aspectsReadBeforePullRequest,
  aspectsReadOf,
  findingLabelsOf,
  type HandedOffFinding,
  inReviewMs,
  type MetricsInput,
  type MetricsPeriod,
  MODEL_CALL_GROUPS_READ,
  prePrFindingLabelsOfRun,
  prePrRecordsByRun,
  type PrePrReviewPair,
  prePrReviewRecordOf,
  type PullRequestOutcome,
  type ReviewOutcome,
  reviewOutcomeOf,
  type SeriesMetricsInput,
  type StatusStep,
} from "@/server/domain/metrics";
import type { AuditReading } from "@/server/domain/metrics-aspects";
import type {
  FailureRecordInput,
  StartedRun,
} from "@/server/domain/metrics-failures";
import type { MetricsScope } from "@/server/domain/metrics-scope";
import type { SpendingRecord } from "@/server/domain/metrics-spending";
import { isPostMergeCi } from "@/server/domain/post-merge";
import { isFindingLabel } from "@/server/domain/pull-request-review";
import { isCloseReason, isFailureKind, isRunResult } from "@/server/domain/run";
import type { ServerStartReason } from "@/server/domain/server-start";
import { isWorkItemKind, isWorkItemSource } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";
import { parseStoredChangeSummary } from "@/server/infrastructure/change-summary";
import { failureRecordedSince } from "@/server/infrastructure/db/failure-recording";
import {
  retryInScope,
  runInScope,
} from "@/server/infrastructure/db/metrics-scope";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  EXCEPT_SETUP,
  IMPLEMENTATION_ONLY,
  periodIndexOf,
  REVIEW_ONLY,
  rowsByPeriod,
  spanOf,
  within,
} from "@/server/infrastructure/db/run-filters";
import {
  audits,
  changeRequestEntries,
  changeRequests,
  designRedos,
  githubPullRequests,
  inputRequests,
  internalErrorCounts,
  prePrReviewCoordinations,
  prePrReviewReaders,
  prePrReviews,
  pullRequestReviews,
  requirementsRedos,
  reviewFindingHandoffs,
  runApiCalls,
  runLaunches,
  runs,
  serverStarts,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { readSendBacks } from "@/server/infrastructure/db/send-back-reads";
import {
  findingEntryFactsOf,
  findingEntryQuery,
} from "@/server/infrastructure/db/sqlite-finding-fix-store";
import { createSqliteInternalErrorStore } from "@/server/infrastructure/db/sqlite-internal-error-store";
import { readPrePrReview } from "@/server/infrastructure/db/sqlite-pre-pr-review-repository";
import { readAspects } from "@/server/infrastructure/db/sqlite-review-reader-repository";
import { parseStoredReport } from "@/server/infrastructure/investigation-report";
import { parseStoredDroppedFindings } from "@/server/infrastructure/review-coordination";
import { parseStoredReviewReport } from "@/server/infrastructure/review-report";

// 実行ごとに、タスクが確認待ちに移った最初の行の通し番号と時刻(UTC のミリ秒)。
function reviewTimes(
  db: AppDatabase,
  runIds: readonly string[],
): Map<string, { readonly id: number; readonly at: number }> {
  const times = new Map<string, { readonly id: number; readonly at: number }>();
  // 空の `IN ()` は書けないので、読まずに返す。
  if (runIds.length === 0) return times;
  const rows = db
    .select({
      runId: runs.id,
      id: workItemStatusChanges.id,
      at: workItemStatusChanges.changedAt,
    })
    .from(workItemStatusChanges)
    .innerJoin(runs, eq(runs.id, workItemStatusChanges.runId))
    .where(
      and(
        eq(workItemStatusChanges.toStatus, "in_review"),
        inArray(runs.id, [...runIds]),
      ),
    )
    .orderBy(
      asc(workItemStatusChanges.changedAt),
      asc(workItemStatusChanges.id),
    )
    .all();
  // 古い順に並ぶので、実行ごとに最初の行だけを取る。
  for (const row of rows) {
    if (!times.has(row.runId)) {
      times.set(row.runId, { id: row.id, at: row.at.getTime() });
    }
  }
  return times;
}

// タスクごとの、状態の履歴。古い順(時刻、通し番号)に並べる。
// 修正の実行の移り変わりは、PR を作った実行ではなく、修正の実行の ID を持つので、タスクで読む。
function statusHistories(
  db: AppDatabase,
  workItemIds: readonly string[],
): Map<string, StatusStep[]> {
  const histories = new Map<string, StatusStep[]>();
  // 空の `IN ()` は書けないので、読まずに返す。
  if (workItemIds.length === 0) return histories;
  const rows = db
    .select({
      workItemId: workItemStatusChanges.workItemId,
      id: workItemStatusChanges.id,
      toStatus: workItemStatusChanges.toStatus,
      at: workItemStatusChanges.changedAt,
    })
    .from(workItemStatusChanges)
    .where(inArray(workItemStatusChanges.workItemId, [...workItemIds]))
    .orderBy(
      asc(workItemStatusChanges.changedAt),
      asc(workItemStatusChanges.id),
    )
    .all();
  for (const row of rows) {
    const step = { id: row.id, toStatus: row.toStatus, at: row.at.getTime() };
    const history = histories.get(row.workItemId);
    if (history === undefined) histories.set(row.workItemId, [step]);
    else history.push(step);
  }
  return histories;
}

// 依頼が、種別のどれかの中身を1件でも持つかを問う条件。値は束縛して渡す。
function hasEntryOfKind(kinds: readonly string[]): SQL {
  const list = sql.join(
    kinds.map((kind) => sql`${kind}`),
    sql`, `,
  );
  return sql`exists (select 1 from ${changeRequestEntries} where ${changeRequestEntries.changeRequestId} = ${changeRequests.id} and ${changeRequestEntries.kind} in (${list}))`;
}

// 依頼が、人が直しを求めた中身(`isCountedAsHumanRequest`)を1件も持たないかを問う条件。
// ファクトリーが並べた中身(`auto_conflict` と `auto_ci`)と、レビューの指摘(`review_finding`)だけでできた依頼が当たる。
// 中身がない行は、正しくない行だが、ここでは数える側(当たらない側)に倒す。
function withoutHumanRequestEntries(): SQL {
  return sql`(exists (select 1 from ${changeRequestEntries} where ${changeRequestEntries.changeRequestId} = ${changeRequests.id}) and not ${hasEntryOfKind(entryKindsAnswering("isCountedAsHumanRequest"))})`;
}

// 実行の、状態の履歴の行(`reason` は理由)があるかを問う条件。
function hasStatusChange(reason: string): SQL {
  return sql`exists (select 1 from ${workItemStatusChanges} where ${workItemStatusChanges.runId} = ${changeRequests.runId} and ${workItemStatusChanges.reason} = ${reason})`;
}

// PR を作った実行ごとに、人が頼んだ修正依頼の数。実行を始めた依頼のうち、次の3つを除く。
// - 質問に答えただけで終えた実行(履歴の理由 `request_answered`)。人が直しを求めたのではない
// - PR がマージされるか閉じられて、中止になった実行。人の「中止」は、履歴に理由 `cancel` の行を残すが、PR の終わりによる中止は、実行の行を残さない
// - ファクトリーが自分で並べた中身(`auto_conflict` と `auto_ci`)と、レビューの指摘(`review_finding`)だけでできた依頼。人が頼んだのではない。ほかの中身と並んだ依頼は、人の中身があるので数える
//   レビューの指摘の依頼は、別に数える(`findingRevisionCounts`)
// 実行を始めていない依頼(待っているものと、始める前に取り下げたもの)は、人の手が入ったとは数えない。
// 取り下げた時刻は見ない。実行を始めた後に取り下げても、その実行は動いたため。
// コミットを足した実行、失敗した実行、進行中の実行、直さないと決めた実行(`request_declined`)、人が中止した実行は数える。
function humanChangeRequestCounts(
  db: AppDatabase,
  runIds: readonly string[],
): Map<string, number> {
  const counts = new Map<string, number>();
  // 空の `IN ()` は書けないので、読まずに返す。
  if (runIds.length === 0) return counts;
  const rows = db
    .select({ runId: changeRequests.originRunId, total: count() })
    .from(changeRequests)
    .innerJoin(runs, eq(runs.id, changeRequests.runId))
    .where(
      and(
        inArray(changeRequests.originRunId, [...runIds]),
        isNotNull(changeRequests.runId),
        not(hasStatusChange("request_answered")),
        not(withoutHumanRequestEntries()),
        or(ne(runs.result, "canceled"), hasStatusChange("cancel")),
      ),
    )
    .groupBy(changeRequests.originRunId)
    .all();
  for (const row of rows) counts.set(row.runId, row.total);
  return counts;
}

// PR を作った実行ごとに、レビューの指摘から始めた修正の数。レビューの指摘(`review_finding`)の中身を1件でも持つ、実行を始めた依頼のうち、
// 人が頼んだ修正依頼(`humanChangeRequestCounts`)と同じ3つを除く。質問に答えただけで終えた実行と、PR の終わりで中止になった実行は、直しとして数えない。
// 人が頼んだ中身と並んだ依頼は、人の修正依頼にも数える。2つの数は、足して使わない。
function findingRevisionCounts(
  db: AppDatabase,
  runIds: readonly string[],
): Map<string, number> {
  const counts = new Map<string, number>();
  // 空の `IN ()` は書けないので、読まずに返す。
  if (runIds.length === 0) return counts;
  const rows = db
    .select({ runId: changeRequests.originRunId, total: count() })
    .from(changeRequests)
    .innerJoin(runs, eq(runs.id, changeRequests.runId))
    .where(
      and(
        inArray(changeRequests.originRunId, [...runIds]),
        isNotNull(changeRequests.runId),
        not(hasStatusChange("request_answered")),
        hasEntryOfKind(FINDING_ENTRY_KINDS),
        or(ne(runs.result, "canceled"), hasStatusChange("cancel")),
      ),
    )
    .groupBy(changeRequests.originRunId)
    .all();
  for (const row of rows) counts.set(row.runId, row.total);
  return counts;
}

// PR を作った実行ごとに、補足を渡して続きを始めた止まりの数。
// 数えるのは、作業のフォルダを持つ実行(連なりの最初の実行)を共有する続きの実行が、始まりとして指す止まりである。
// 作業のフォルダを持つ実行は、PR を作った実行の `continues_run_id`、なければ `origin_run_id`、なければ自分である(`workTreeOwnerId`)。
// 答えただけで続きを始めていない止まりと、続きの実行を持たない止まりは数えない。
// 修正の実行は、止まりから始まらないので、数えない。
function humanInputCounts(
  db: AppDatabase,
  runIds: readonly string[],
): Map<string, number> {
  const counts = new Map<string, number>();
  // 空の `IN ()` は書けないので、読まずに返す。
  if (runIds.length === 0) return counts;
  const pullRequestRuns = alias(runs, "pull_request_runs");
  const rows = db
    .select({ runId: pullRequestRuns.id, total: count() })
    .from(pullRequestRuns)
    .innerJoin(
      runs,
      eq(
        runs.continuesRunId,
        sql`coalesce(${pullRequestRuns.continuesRunId}, ${pullRequestRuns.originRunId}, ${pullRequestRuns.id})`,
      ),
    )
    .innerJoin(inputRequests, eq(inputRequests.continuationRunId, runs.id))
    .where(inArray(pullRequestRuns.id, [...runIds]))
    .groupBy(pullRequestRuns.id)
    .all();
  for (const row of rows) counts.set(row.runId, row.total);
  return counts;
}

// 不具合のタスクが、原因として結んだタスクの ID。結んでいるタスクは、削除したものも含む(完全に消えたタスクは、結びも消える)。
function itemsWithDefects(
  db: AppDatabase,
  workItemIds: readonly string[],
): Set<string> {
  // 空の `IN ()` は書けないので、読まずに返す。
  if (workItemIds.length === 0) return new Set();
  return new Set(
    db
      .selectDistinct({ id: workItems.causedByWorkItemId })
      .from(workItems)
      .where(inArray(workItems.causedByWorkItemId, [...workItemIds]))
      .all()
      // `IN` が null を拾うことはないが、列の型は null を含むので、型の上だけ外す。
      .map((row) => row.id)
      .filter((id): id is string => id !== null),
  );
}

// 保存した変更の要約を読み戻す。要約がないものと、読み戻せないものは、記録がないものとして扱う。
// 読み戻せない値で、ほかの数字を読めなくしないため。
// 読み戻せなかったことは、この数字を読む道ではログに残さない。実行の記録そのものを読むとき(`sqlite-run-repository`)だけ、ログに残す。
function summaryOf(stored: string | null): ChangeSummary | null {
  const parsed = parseStoredChangeSummary(stored);
  return parsed.kind === "summary" ? parsed.summary : null;
}

// 期間の番号を受け取り、その期間に読んだものを返す。期間の並びを1回で読んだ後に、期間ごとに分けるために使う。
type ByPeriod<T> = (index: number) => T;

// 期間ごとの集計の行の数を出す。1件もない期間は、行がないので 0 にする。
function sumOf(rows: readonly { readonly total: number }[]): number {
  return rows.reduce((sum, row) => sum + row.total, 0);
}

function readPullRequests(
  db: AppDatabase,
  periods: readonly MetricsPeriod[],
  scope: MetricsScope,
  options: { readonly summaries: boolean },
): ByPeriod<PullRequestOutcome[]> {
  // PR の変更の要約は、PR を push した実行(PR を作った実行と、その修正の実行)のうち、要約を持つ最新の実行のもの。
  // 修正の実行は、PR を作った実行を `origin_run_id` で指す。要約を持たない実行(差分を読めなかった実行など)は、読み飛ばす。
  // 行ごとの相関副問い合わせで引く。`runs_origin_run_id_idx` と主キーで引けるので、PR ごとに実行を読み直さない。
  const pushRuns = alias(runs, "push_runs");
  // 要約を使わない読み出しでは、副問い合わせを流さない。
  const latestSummary = !options.summaries
    ? sql<string | null>`null`
    : sql<string | null>`(
    select ${pushRuns.changeSummary}
    from ${runs} as push_runs
    where (${pushRuns.id} = ${runs.id} or ${pushRuns.originRunId} = ${runs.id})
      and ${pushRuns.changeSummary} is not null
    order by ${pushRuns.startedAt} desc, ${pushRuns.id} desc
    limit 1
  )`;
  const rows = db
    .select({
      periodIndex: periodIndexOf(workItemStatusChanges.changedAt, periods),
      runId: runs.id,
      workItemId: runs.workItemId,
      endId: workItemStatusChanges.id,
      reason: workItemStatusChanges.reason,
      closeReason: runs.closeReason,
      humanCommitCount: runs.humanCommitCount,
      postMergeCi: runs.postMergeCi,
      fixCount: runs.fixCount,
      createdAt: workItems.createdAt,
      changeSummary: latestSummary,
    })
    .from(workItemStatusChanges)
    .innerJoin(runs, eq(runs.id, workItemStatusChanges.runId))
    .innerJoin(workItems, eq(workItems.id, runs.workItemId))
    .where(
      and(
        inArray(workItemStatusChanges.reason, ["pr_merged", "pr_closed"]),
        within(workItemStatusChanges.changedAt, spanOf(periods)),
        IMPLEMENTATION_ONLY,
        runInScope(runs.id, scope),
      ),
    )
    .orderBy(asc(workItemStatusChanges.id))
    .all();
  const runIds = rows.map((row) => row.runId);
  const reviewed = reviewTimes(db, runIds);
  const workItemIds = [...new Set(rows.map((row) => row.workItemId))];
  const histories = statusHistories(db, workItemIds);
  const withDefects = itemsWithDefects(db, workItemIds);
  const requested = humanChangeRequestCounts(db, runIds);
  const findingRevisions = findingRevisionCounts(db, runIds);
  const inputs = humanInputCounts(db, runIds);
  const toOutcome = (row: (typeof rows)[number]): PullRequestOutcome => {
    const { closeReason } = row;
    // 閉じた理由は DB では検査しない文字列なので、読み戻すときに確かめる(保存先の `toRun` と同じ)。
    if (closeReason !== null && !isCloseReason(closeReason)) {
      throw new Error(
        `Invalid run row ${row.runId}: closeReason invalid_value`,
      );
    }
    // マージの後の CI の結果も、DB では検査しない文字列なので、読み戻すときに確かめる。
    const { postMergeCi } = row;
    if (postMergeCi !== null && !isPostMergeCi(postMergeCi)) {
      throw new Error(
        `Invalid run row ${row.runId}: postMergeCi invalid_value`,
      );
    }
    const review = reviewed.get(row.runId);
    // 終わりの行は、タスクの履歴にあるので、`history` が undefined になるのは型の上だけ。
    const history = histories.get(row.workItemId);
    return {
      runId: row.runId,
      workItemId: row.workItemId,
      outcome: row.reason === "pr_merged" ? "merged" : "closed",
      closeReason,
      humanCommitCount: row.humanCommitCount,
      humanChangeRequestCount: requested.get(row.runId) ?? 0,
      findingRevisionCount: findingRevisions.get(row.runId) ?? 0,
      humanInputCount: inputs.get(row.runId) ?? 0,
      fixCount: row.fixCount,
      createdAt: row.createdAt.getTime(),
      reviewedAt: review?.at ?? null,
      inReviewMs:
        review === undefined || history === undefined
          ? null
          : inReviewMs(history, review.id, row.endId),
      postMergeCi,
      hasLaterDefect: withDefects.has(row.workItemId),
      changeSummary: summaryOf(row.changeSummary),
    };
  };
  const inPeriod = rowsByPeriod(rows);
  return (index) => inPeriod(index).map(toOutcome);
}

// 期間の中でマージされたタスクの、すべての実行の費用と時間。実行を始めた時刻は問わない。
// 絞り込みは、マージした実行と、足す実行の両方に掛ける。別のリポジトリで使った分は、入れない。
function readMergedItemRuns(
  db: AppDatabase,
  periods: readonly MetricsPeriod[],
  scope: MetricsScope,
): ByPeriod<SeriesMetricsInput["mergedItemRuns"]> {
  const mergeRuns = alias(runs, "merge_runs");
  // 1つのタスクが、同じ期間に2回マージされても、実行は1回だけ数える。
  const merged = db
    .selectDistinct({
      workItemId: mergeRuns.workItemId,
      periodIndex: periodIndexOf(workItemStatusChanges.changedAt, periods),
    })
    .from(workItemStatusChanges)
    .innerJoin(mergeRuns, eq(mergeRuns.id, workItemStatusChanges.runId))
    .innerJoin(workItems, eq(workItems.id, mergeRuns.workItemId))
    .where(
      and(
        eq(workItemStatusChanges.reason, "pr_merged"),
        within(workItemStatusChanges.changedAt, spanOf(periods)),
        IMPLEMENTATION_ONLY,
        runInScope(mergeRuns.id, scope),
      ),
    )
    .as("merged");
  const inPeriod = rowsByPeriod(
    db
      .select({
        periodIndex: merged.periodIndex,
        costUsd: runs.costUsd,
        activeMs: runs.activeMs,
      })
      .from(runs)
      .innerJoin(merged, eq(merged.workItemId, runs.workItemId))
      .where(runInScope(runs.id, scope))
      .orderBy(asc(runs.startedAt), asc(runs.id))
      .all(),
  );
  return (index) =>
    inPeriod(index).map(({ costUsd, activeMs }) => ({ costUsd, activeMs }));
}

// 期間の中の、利用者の「やり直す」の数。
function countRetries(
  db: AppDatabase,
  periods: readonly MetricsPeriod[],
  scope: MetricsScope,
): ByPeriod<number> {
  const periodIndex = periodIndexOf(workItemStatusChanges.changedAt, periods);
  const inPeriod = rowsByPeriod(
    db
      .select({ periodIndex, total: count() })
      .from(workItemStatusChanges)
      .innerJoin(workItems, eq(workItems.id, workItemStatusChanges.workItemId))
      .where(
        and(
          eq(workItemStatusChanges.reason, "retry"),
          within(workItemStatusChanges.changedAt, spanOf(periods)),
          IMPLEMENTATION_ONLY,
          retryInScope(scope),
        ),
      )
      .groupBy(sql`${periodIndex}`)
      .all(),
  );
  return (index) => sumOf(inPeriod(index));
}

// 人が要件か設計のやり直しを頼んで終えた実行。実行は、文書を書き直す新しい実行に替わるので、始めた実行の数に入れない。
// 入れると、同じ作業が2回始まったことになり、止まった割合の分母が増えて、割合が下がる。
function endedByGateRedo(db: AppDatabase) {
  return and(
    notInArray(
      runs.id,
      db.select({ id: designRedos.previousRunId }).from(designRedos),
    ),
    notInArray(
      runs.id,
      db
        .select({ id: requirementsRedos.previousRunId })
        .from(requirementsRedos),
    ),
  );
}

// 要件か設計を書いて、人の承認を待つために止めた理由。決めたとおりの流れなので、止まった実行に数えない。
// 数えると、うまく進んだ実行でも、承認の門を通るだけで、止まった割合が上がる。
// 見本の直しを終えて門へ戻った停止も、数えない。
const APPROVAL_WAIT_REASONS: StatusChangeReason[] = [
  ...GATE_DOCUMENT_NAMES.map((document) => GATE_DOCUMENTS[document].written),
  "mockup_returned",
];

// 人が、変更は要らないとして、入力待ちから完了にした理由。
const CHANGE_UNNEEDED: StatusChangeReason = "no_change_needed";

// 期間の中に始めた実行のうち、条件に合う状態の履歴を持つものの ID。
function startedRunIdsWithChange(
  db: AppDatabase,
  periods: readonly MetricsPeriod[],
  change: SQL | undefined,
): ReadonlySet<string> {
  return new Set(
    db
      .selectDistinct({ id: runs.id })
      .from(runs)
      .innerJoin(
        workItemStatusChanges,
        eq(workItemStatusChanges.runId, runs.id),
      )
      .innerJoin(workItems, eq(workItems.id, runs.workItemId))
      .where(
        and(
          within(runs.startedAt, spanOf(periods)),
          change,
          IMPLEMENTATION_ONLY,
        ),
      )
      .all()
      .map((row) => row.id),
  );
}

// ファクトリーが一時停止にしたかは、状態の履歴で見る。実行の一時停止の理由の列は、再開で NULL に戻るため。
// タスクは、止まった実行の並びだけが使うので、区切りごとの数字(`items` が偽)では返さない。
function readStartedRuns(
  db: AppDatabase,
  periods: readonly MetricsPeriod[],
  scope: MetricsScope,
  options: { readonly items: boolean },
): ByPeriod<StartedRun[]> {
  const paused = startedRunIdsWithChange(
    db,
    periods,
    and(
      eq(workItemStatusChanges.toStatus, "paused"),
      eq(workItemStatusChanges.actor, "factory"),
      notInArray(workItemStatusChanges.reason, APPROVAL_WAIT_REASONS),
    ),
  );
  const unneeded = startedRunIdsWithChange(
    db,
    periods,
    eq(workItemStatusChanges.reason, CHANGE_UNNEEDED),
  );
  const inPeriod = rowsByPeriod(
    db
      .select({
        periodIndex: periodIndexOf(runs.startedAt, periods),
        id: runs.id,
        result: runs.result,
        failureKind: runs.failureKind,
        startedAt: runs.startedAt,
        inputRequestId: inputRequests.id,
        workItem: {
          id: workItems.id,
          number: workItems.number,
          title: workItems.title,
        },
        deletedAt: workItems.deletedAt,
      })
      .from(runs)
      .innerJoin(workItems, eq(workItems.id, runs.workItemId))
      // 1つの実行に、入力待ちの止まりは1つまでなので、行は増えない。
      .leftJoin(inputRequests, eq(inputRequests.runId, runs.id))
      .where(
        and(
          within(runs.startedAt, spanOf(periods)),
          IMPLEMENTATION_ONLY,
          endedByGateRedo(db),
          runInScope(runs.id, scope),
        ),
      )
      .orderBy(asc(runs.startedAt), asc(runs.id))
      .all(),
  );
  return (index) =>
    inPeriod(index).map((row) => {
      if (!isRunResult(row.result)) {
        throw new Error(`Invalid run row ${row.id}: result invalid_value`);
      }
      // 読めない理由は、ほかの数字を読めなくしないよう、投げずに、理由の記録がないものにする。
      return {
        result: row.result,
        pausedByFactory: paused.has(row.id),
        failureKind:
          row.failureKind !== null && isFailureKind(row.failureKind)
            ? row.failureKind
            : null,
        awaitedInput: row.inputRequestId !== null,
        changeUnneeded: unneeded.has(row.id),
        startedAt: row.startedAt,
        workItem: options.items && row.deletedAt === null ? row.workItem : null,
      };
    });
}

// 期間の中に始めた、すべての実行の費用。タスクの種別と追加元ごとに足す。
function readSpending(
  db: AppDatabase,
  periods: readonly MetricsPeriod[],
  scope: MetricsScope,
): ByPeriod<SpendingRecord[]> {
  const periodIndex = periodIndexOf(runs.startedAt, periods);
  const inPeriod = rowsByPeriod(
    db
      .select({
        periodIndex,
        kind: workItems.kind,
        source: workItems.source,
        costUsd: sum(runs.costUsd).mapWith(Number),
      })
      .from(runs)
      .innerJoin(workItems, eq(workItems.id, runs.workItemId))
      .where(
        and(
          within(runs.startedAt, spanOf(periods)),
          runInScope(runs.id, scope),
        ),
      )
      .groupBy(sql`${periodIndex}`, workItems.kind, workItems.source)
      .orderBy(asc(workItems.kind), asc(workItems.source))
      .all(),
  );
  return (index) =>
    inPeriod(index).map(({ kind, source, costUsd }) => {
      // 種別と追加元は、DB では検査しない文字列なので、読み戻すときに確かめる。
      if (!isWorkItemKind(kind)) {
        throw new Error("Invalid work item row: kind invalid_value");
      }
      if (!isWorkItemSource(source)) {
        throw new Error("Invalid work item row: source invalid_value");
      }
      return { kind, source, costUsd };
    });
}

const UNEXPECTED: ServerStartReason = "unexpected";

// 内部エラーと、予期しない停止の件数。記録がプロダクトもリポジトリも持たないので、絞り込みを受けず、いつも全体を数える。
function readFailures(
  db: AppDatabase,
  periods: readonly MetricsPeriod[],
): (index: number, period: MetricsPeriod) => FailureRecordInput {
  const errorsSince = failureRecordedSince(db, "internal_errors");
  const startsSince = failureRecordedSince(db, "server_starts");
  const errorPeriod = periodIndexOf(internalErrorCounts.bucketStart, periods);
  const errors = rowsByPeriod(
    db
      .select({
        periodIndex: errorPeriod,
        total: sum(internalErrorCounts.count).mapWith(Number),
      })
      .from(internalErrorCounts)
      .where(within(internalErrorCounts.bucketStart, spanOf(periods)))
      .groupBy(sql`${errorPeriod}`)
      .all(),
  );
  const startPeriod = periodIndexOf(serverStarts.startedAt, periods);
  const stops = rowsByPeriod(
    db
      .select({ periodIndex: startPeriod, total: count() })
      .from(serverStarts)
      .where(
        and(
          eq(serverStarts.reason, UNEXPECTED),
          within(serverStarts.startedAt, spanOf(periods)),
          // 掃除は、いちばん新しい起動を、古くても残す。記録が揃っている始まりより前の行は、数えない。
          within(serverStarts.startedAt, { since: startsSince, until: null }),
        ),
      )
      .groupBy(sql`${startPeriod}`)
      .all(),
  );
  return (index, period) => ({
    period,
    internalErrors: {
      recordedSince: errorsSince,
      count: sumOf(errors(index)),
    },
    unexpectedStops: {
      recordedSince: startsSince,
      count: sumOf(stops(index)),
    },
  });
}

// レビューの流れのタスクの実行のうち、期間の中に始めて、報告を残したもの。
// 報告を残していない実行(失敗、中止、動いている実行)は、費用も数えない。
// 報告を読み戻せない実行も入れない。動かしたかも、指摘も分からないため。ほかの実行と数字を読めなくしないよう、投げない。
// 動かしたかは、報告の事実を使う。報告は、レビューの記録(`pull_request_reviews`)の事実を書き写したもので、記録のない実行は報告を持たない。
function readReviews(
  db: AppDatabase,
  periods: readonly MetricsPeriod[],
  scope: MetricsScope,
  options: { readonly summaries: boolean },
): ByPeriod<ReviewOutcome[]> {
  const inPeriod = rowsByPeriod(
    db
      .select({
        periodIndex: periodIndexOf(runs.startedAt, periods),
        reviewReport: runs.reviewReport,
        costUsd: runs.costUsd,
        activeMs: runs.activeMs,
        changeSummary: runs.changeSummary,
      })
      .from(runs)
      .innerJoin(workItems, eq(workItems.id, runs.workItemId))
      .where(
        and(
          within(runs.startedAt, spanOf(periods)),
          isNotNull(runs.reviewReport),
          REVIEW_ONLY,
          runInScope(runs.id, scope),
        ),
      )
      .orderBy(asc(runs.startedAt), asc(runs.id))
      .all(),
  );
  return (index) =>
    inPeriod(index).flatMap((row) => {
      const stored = parseStoredReviewReport(row.reviewReport);
      return stored.kind === "report"
        ? [
            reviewOutcomeOf(
              stored.report,
              row.costUsd,
              row.activeMs,
              options.summaries ? summaryOf(row.changeSummary) : null,
            ),
          ]
        : [];
    });
}

// 期間の中に始めたレビューの実行の指摘のうち、元のタスクに渡したもの。
// 指摘は、書いたレビューの実行を始めた時刻で期間に入れる(`readReviews` と同じ)。
// レビューのタスクを完全に消した後の指摘は、実行の列が NULL なので、結びに当たらず、入らない。
// 状態はここで決めない。指摘ごとに、運んだ依頼の中身をすべて集める。同じ指摘は持ち越しで複数の中身を持ち、いちばん新しい中身で決める(`judgeFindingFixOfOrigin`)。
function readHandedOffFindings(
  db: AppDatabase,
  periods: readonly MetricsPeriod[],
  scope: MetricsScope,
): ByPeriod<HandedOffFinding[]> {
  const reviewRuns = alias(runs, "review_runs");
  const counted = and(
    within(reviewRuns.startedAt, spanOf(periods)),
    runInScope(reviewRuns.id, scope),
  );
  // 指摘の中身の問い合わせは、列をほかの読み手と共有するので、期間に入る実行は、別に読む。
  const runsInPeriod = rowsByPeriod(
    db
      .selectDistinct({
        id: reviewRuns.id,
        periodIndex: periodIndexOf(reviewRuns.startedAt, periods),
      })
      .from(reviewFindingHandoffs)
      .innerJoin(
        reviewRuns,
        eq(reviewRuns.id, reviewFindingHandoffs.reviewRunId),
      )
      .where(counted)
      .all(),
  );
  const rows = findingEntryQuery(db)
    .innerJoin(reviewRuns, eq(reviewRuns.id, reviewFindingHandoffs.reviewRunId))
    .where(counted)
    .orderBy(
      asc(reviewRuns.startedAt),
      asc(reviewRuns.id),
      asc(reviewFindingHandoffs.findingIndex),
      asc(changeRequestEntries.id),
    )
    .all();
  const findings = new Map<
    string,
    {
      reviewRunId: string | null;
      label: HandedOffFinding["label"];
      entries: FindingEntryFacts[];
      originExists: boolean;
    }
  >();
  for (const row of rows) {
    // 印は、持ち越した行も含めて、すべての行で確かめる。
    if (!isFindingLabel(row.label)) {
      throw new Error(
        `Invalid finding entry row ${row.entryId}: label invalid_value`,
      );
    }
    // 同じ指摘の中身は、同じ印と同じ元のタスクを持つ。最初の行から取る。
    const key = `${row.reviewRunId}:${row.findingIndex}`;
    const facts = findingEntryFactsOf(row);
    const found = findings.get(key);
    if (found !== undefined) {
      found.entries.push(facts);
      continue;
    }
    findings.set(key, {
      reviewRunId: row.reviewRunId,
      label: row.label,
      entries: [facts],
      originExists: row.originId !== null && row.originDeletedAt === null,
    });
  }
  return (index) => {
    const runIds = new Set<string | null>(
      runsInPeriod(index).map(({ id }) => id),
    );
    return [...findings.values()]
      .filter(({ reviewRunId }) => runIds.has(reviewRunId))
      .map(({ label, entries, originExists }) => ({
        label,
        entries,
        originExists,
      }));
  };
}

// PR 前のレビューの記録の行を、数える1件にする。
// 読み戻せない行は、失敗(`unreadable_record`)として数え、ログには書かない(実行の記録を読むとき(`sqlite-pre-pr-review-repository`)だけ、ログに残す)。
// 読み戻せない値で、ほかの数字を読めなくしないため。
function recordOf(row: typeof prePrReviews.$inferSelect) {
  return prePrReviewRecordOf(readPrePrReview(row, () => undefined));
}

// 期間の中に記録した、PR 前のレビュー。記録した時刻で期間に入れる。
// 実装の流れのタスクの実行だけを数える(PR の数字と同じ)。
function readPrePrRecords(
  db: AppDatabase,
  period: MetricsPeriod,
  scope: MetricsScope,
): MetricsInput["prePrReviews"]["records"] {
  return db
    .select({ review: prePrReviews })
    .from(prePrReviews)
    .innerJoin(runs, eq(runs.id, prePrReviews.runId))
    .innerJoin(workItems, eq(workItems.id, runs.workItemId))
    .where(
      and(
        within(prePrReviews.createdAt, period),
        IMPLEMENTATION_ONLY,
        runInScope(runs.id, scope),
      ),
    )
    .orderBy(asc(prePrReviews.createdAt), sql`${prePrReviews}.rowid`)
    .all()
    .map((row) => recordOf(row.review));
}

// PR を作った実行ごとの、PR 前のレビューのすべての記録。実行ごとに、記録した順に並べる。
// どの記録で結ぶかは、domain が決める(`prePrFindingLabelsOfRun`)。
// 指摘を直してから push した実行は、push したコミット(`pushed_sha`)が、レビューしたコミットの後になるので、コミットでは結ばない。
// PR を作る実行は、PR を作ると終わるので、実行の記録は、どれも PR を作る前に記録したものである。
function readPrePrRecordsOfRuns(
  db: AppDatabase,
  runIds: readonly string[],
): MetricsInput["prePrReviews"]["atPullRequests"] {
  // 空の `IN ()` は書けないので、読まずに返す。
  if (runIds.length === 0) return [];
  return db
    .select({ review: prePrReviews })
    .from(prePrReviews)
    .where(inArray(prePrReviews.runId, [...new Set(runIds)]))
    .orderBy(
      asc(prePrReviews.runId),
      asc(prePrReviews.createdAt),
      sql`${prePrReviews}.rowid`,
    )
    .all()
    .map((row) => ({
      runId: row.review.runId,
      record: recordOf(row.review),
    }));
}

// PR を作った実行と、その PR のレビューの実行。1つの問い合わせで、`runs` を別の役で結ぶための名前である。
const creationRuns = alias(runs, "creation_runs");
const postRuns = alias(runs, "post_runs");

// PR を作った実行を、レビューした PR の記録に結ぶ条件。元のタスクの探し方(`resolve-review-origin`)と同じ決まりである。
// - リポジトリの表記(大文字と小文字を区別しない)と PR の番号が同じ
// - PR を作った実行(`origin_run_id` がない実行)で、実行が GitHub の ID を持てば、PR の記録の ID と同じ
//   ID を持たない実行は、元の Issue の記録とプロダクトの登録の ID を照らさず、表記と番号だけで結ぶ
function madePullRequest(): SQL | undefined {
  return and(
    isNull(creationRuns.originRunId),
    eq(creationRuns.prNumber, githubPullRequests.number),
    eq(
      sql<string>`lower(${creationRuns.repository})`,
      sql<string>`lower(${githubPullRequests.repositoryFullName})`,
    ),
    or(
      isNull(creationRuns.repositoryId),
      eq(creationRuns.repositoryId, githubPullRequests.repositoryGithubId),
    ),
  );
}

// PR を作った実行と、入力待ちから続けた連なりが同じ実行。PR を作った実行も入る。
const chainRuns = alias(runs, "chain_runs");

// 連なりの実行を、PR を作った実行に結ぶ条件。監査の頼みに載せるレビュー(`sqlite-merged-audit-store.ts` の `readPrePrAudit`)と、同じ決まりである。
function inChain(): SQL | undefined {
  const firstRunId = sql<string>`coalesce(${creationRuns.continuesRunId}, ${creationRuns.id})`;
  return or(
    eq(chainRuns.id, firstRunId),
    eq(chainRuns.continuesRunId, firstRunId),
  );
}

// 期間の中に始めた PR 後のレビューのうち、PR を作った実行が push したコミットを読み、その実行の最後の PR 前の記録が、レビューした記録であるもの。
// PR 前の側は、PR を分ける数字(`readPrePrRecordsOfRuns`)と同じく、実行のすべての記録を合わせる(`prePrFindingLabelsOfRun`)。
// 指摘を直してから push した実行は、PR 後のレビューが読むコミットが、PR 前のレビューが読んだコミットの後になる。
// PR 後のレビューは、PR を作った実行が push したコミットを読んだ、最初に報告を残した実行である。
// 同じ先頭のコミットの再レビューは、返信を受けて始めるので、突き合わせに入れない。
// レビューのタスクから PR を作った実行への結びは、`madePullRequest` にある。
// 同じ PR を作った実行が複数あって、同じコミットを push していれば、最後の記録がレビューした記録である実行のうち、いちばん新しい実行を取る。
// 最後の記録を読み戻せない実行は、レビューした記録でないとは言えないので、古い実行へ下がらず、組から外す。
// PR 後のレビューの報告は、読み戻せなければ組から外す(`readReviews` と同じ)。
// 指摘について何も言えない報告は、組に入れるが、数えるときに外す。
function readPrePrPairs(
  db: AppDatabase,
  period: MetricsPeriod,
  scope: MetricsScope,
): PrePrReviewPair[] {
  const earlierReviews = alias(pullRequestReviews, "earlier_reviews");
  const earlierRuns = alias(runs, "earlier_runs");
  // 同じ PR の同じ先頭のコミットで、先に報告を残した実行があるか。
  const hasEarlierReport = sql`exists (
    select 1
    from ${pullRequestReviews} as earlier_reviews
    inner join ${runs} as earlier_runs on ${earlierRuns.id} = ${earlierReviews.runId}
    where ${earlierReviews.githubNodeId} = ${pullRequestReviews.githubNodeId}
      and ${earlierReviews.headSha} = ${pullRequestReviews.headSha}
      and ${earlierRuns.reviewReport} is not null
      and (${earlierRuns.startedAt} < ${postRuns.startedAt}
        or (${earlierRuns.startedAt} = ${postRuns.startedAt} and ${earlierRuns.id} < ${postRuns.id}))
  )`;
  const rows = db
    .select({
      reviewId: pullRequestReviews.id,
      post: postRuns.reviewReport,
      creationRunId: creationRuns.id,
    })
    .from(pullRequestReviews)
    .innerJoin(postRuns, eq(postRuns.id, pullRequestReviews.runId))
    .innerJoin(workItems, eq(workItems.id, postRuns.workItemId))
    .innerJoin(
      githubPullRequests,
      eq(githubPullRequests.githubNodeId, pullRequestReviews.githubNodeId),
    )
    .innerJoin(
      creationRuns,
      and(
        madePullRequest(),
        eq(creationRuns.pushedSha, pullRequestReviews.headSha),
      ),
    )
    .where(
      and(
        within(postRuns.startedAt, period),
        isNotNull(postRuns.reviewReport),
        REVIEW_ONLY,
        runInScope(postRuns.id, scope),
        not(hasEarlierReport),
      ),
    )
    .orderBy(
      asc(postRuns.startedAt),
      asc(postRuns.id),
      desc(creationRuns.startedAt),
      desc(creationRuns.id),
    )
    .all();
  const recordsOfRun = prePrRecordsByRun(
    readPrePrRecordsOfRuns(
      db,
      rows.map((row) => row.creationRunId),
    ),
  );
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    if (seen.has(row.reviewId)) return [];
    const records = recordsOfRun.get(row.creationRunId) ?? [];
    const last = records.at(-1);
    // 最後の記録を読み戻せない実行は、レビューした記録でないとは言えないので、古い実行へ下がらずに外す。
    if (last?.outcome === "failed" && last.reason === "unreadable_record") {
      seen.add(row.reviewId);
      return [];
    }
    // 最後の記録がレビューした記録でない実行は、組にせず、同じ PR を作った、次に新しい実行を見る。
    // 下がるかは最後の記録の結果だけで決まる。最後がレビューした記録なら、印が null でも、この実行で決める。
    if (last?.outcome !== "reviewed") return [];
    seen.add(row.reviewId);
    const post = parseStoredReviewReport(row.post);
    // 報告を読み戻せない PR 後のレビューは、`readReviews` と同じく外す。
    if (post.kind !== "report") return [];
    return [
      {
        pre: prePrFindingLabelsOfRun(records),
        post: findingLabelsOf(post.report),
      },
    ];
  });
}

// 期間の中に始めた起動の数と、そのうち記録を持つ起動の数と、モデル名ごとの記録の合計と、モデルと effort の組ごとの記録の合計と、全体の合計。
// 起動を始めた時刻(`system/init` を受けた時刻。ファクトリーの時計)で期間に入れる。送り手が書いた時刻は使わない。
// 起動の記録と、記録の結びは、鍵と実行が同じであること。起動の記録を持たない記録は数えない。
// 初期設定のタスクは、ほかの数字と同じく数えない。実装、レビュー、調査、監査の起動は、どれも数える。
// 数える記録の種類は、`request` と `error` だけである。ほかの種類の行は、読み戻せないものとして数えない。
// 行は、SQL で集計して受け取る。モデル名と effort は、送り手が決めるので、数千の名前がありうる。
// そのため、行は、並びの先頭から `MODEL_CALL_GROUPS_READ` までしか読まない。全体の合計は、打ち切る前の行から数える。

// 呼び出しの記録の行を、起動の記録に結ぶ条件。
// 単項の `+` は、実行の列の項に索引を使わせない。実行ごとの索引で引くと、起動ごとに実行の全記録を読むため、起動の鍵の索引で引かせる。
function callBelongsToLaunch(): SQL | undefined {
  return and(
    eq(runApiCalls.launchKey, runLaunches.telemetryKey),
    sql`+${runApiCalls.runId} = ${runLaunches.runId}`,
  );
}

// 依頼の数、失敗の数、依頼の費用の合計の式。
const REQUESTS = sql<number>`count(case when ${runApiCalls.kind} = 'request' then 1 end)`;
const FAILURES = sql<number>`count(case when ${runApiCalls.kind} = 'error' then 1 end)`;
const COST_MICROS = sql<
  number | null
>`sum(case when ${runApiCalls.kind} = 'request' then ${runApiCalls.costUsdMicros} end)`;

function readModelCalls(
  db: AppDatabase,
  period: MetricsPeriod,
  scope: MetricsScope,
): MetricsInput["modelCalls"] {
  const inPeriod = and(
    within(runLaunches.initializedAt, period),
    EXCEPT_SETUP,
    runInScope(runs.id, scope),
  );
  const counted = inArray(runApiCalls.kind, ["request", "error"]);
  const hasRecords = sql`exists (select 1 from ${runApiCalls} where ${runApiCalls.launchKey} = ${runLaunches.telemetryKey} and +${runApiCalls.runId} = ${runLaunches.runId} and ${runApiCalls.kind} in ('request', 'error'))`;
  // 集計は常に1行を返す。型の上で行がないことを考えずに済むよう、合計する。
  const launchCounts = db
    .select({
      launches: count(),
      withRecords: sql<number>`count(case when ${hasRecords} then 1 end)`,
    })
    .from(runLaunches)
    .innerJoin(runs, eq(runs.id, runLaunches.runId))
    .innerJoin(workItems, eq(workItems.id, runs.workItemId))
    .where(inPeriod)
    .all()
    .reduce(
      (total, row) => ({
        launches: total.launches + row.launches,
        withRecords: total.withRecords + row.withRecords,
      }),
      { launches: 0, withRecords: 0 },
    );
  return {
    launches: launchCounts.launches,
    launchesWithRecords: launchCounts.withRecords,
    ...readModelCallSums(db, and(inPeriod, counted)),
  };
}

// モデルごとの合計、モデルと effort の組ごとの合計、全体の合計。
// 記録を通して読むのは、組ごとに足す1回だけである。モデルごとの合計と全体の合計は、組ごとの合計から足す。
// 3つを1つの文で読むのは、組ごとの合計を、SQLite に1回だけ作らせるため。2回以上使う `with` の表は、1回だけ作られる。別の文に分けると、文ごとに、記録を読み直す。
function readModelCallSums(
  db: AppDatabase,
  condition: SQL | undefined,
): Pick<MetricsInput["modelCalls"], "models" | "byEffort" | "totals"> {
  // effort のない呼び出し(記録する前の版の記録と、effort を知らせない失敗)も、1つの組として残す。落とすと、合計が合わなくなる。
  const pairs = db.$with("call_pairs").as(
    db
      .select({
        model: runApiCalls.model,
        effort: runApiCalls.effort,
        requests: REQUESTS.as("requests"),
        failures: FAILURES.as("failures"),
        costUsdMicros: COST_MICROS.as("cost_usd_micros"),
      })
      .from(runApiCalls)
      .innerJoin(runLaunches, callBelongsToLaunch())
      .innerJoin(runs, eq(runs.id, runLaunches.runId))
      .innerJoin(workItems, eq(workItems.id, runs.workItemId))
      .where(condition)
      .groupBy(runApiCalls.model, runApiCalls.effort),
  );
  // 費用の分からない行だけなら、合計も null のままにする(SQLite の `sum` の決まり)。
  const sums = {
    requests: sql<number>`coalesce(sum(${pairs.requests}), 0)`,
    failures: sql<number>`coalesce(sum(${pairs.failures}), 0)`,
    costUsdMicros: sql<number | null>`sum(${pairs.costUsdMicros})`,
  };
  const models = db.$with("call_models").as(
    db
      .select({
        model: pairs.model,
        requests: sums.requests.as("requests"),
        failures: sums.failures.as("failures"),
        costUsdMicros: sums.costUsdMicros.as("cost_usd_micros"),
      })
      .from(pairs)
      .groupBy(pairs.model),
  );
  // 並びは、画面の並び(`computeMetrics`)と同じにする。名前のない行は最後で、費用の高い順、依頼の多い順、名前の順である。
  const topModels = db
    .select()
    .from(models)
    .orderBy(
      sql`${models.model} is null`,
      sql`coalesce(${models.costUsdMicros}, 0) desc`,
      desc(models.requests),
      asc(models.model),
    )
    .limit(MODEL_CALL_GROUPS_READ)
    .as("top_models");
  // 並びは、上のモデルごとの並びに、effort の名前の順を足す。effort のない行は、同じモデルの中で後ろに置く。
  const topPairs = db
    .select()
    .from(pairs)
    .orderBy(
      sql`${pairs.model} is null`,
      sql`coalesce(${pairs.costUsdMicros}, 0) desc`,
      desc(pairs.requests),
      asc(pairs.model),
      sql`${pairs.effort} is null`,
      asc(pairs.effort),
    )
    .limit(MODEL_CALL_GROUPS_READ)
    .as("top_pairs");
  const rows = db
    .with(pairs, models)
    .select({
      part: sql<"total" | "model" | "pair">`'total'`,
      model: sql<string | null>`null`,
      effort: sql<string | null>`null`,
      ...sums,
      // 名前の数は、名前のない行も1つに数える。
      models: sql<number>`(select count(*) from ${models})`,
      groups: sql<number>`count(*)`,
    })
    .from(pairs)
    .unionAll(
      db
        .select({
          part: sql<"total" | "model" | "pair">`'model'`,
          model: topModels.model,
          effort: sql<string | null>`null`,
          requests: topModels.requests,
          failures: topModels.failures,
          costUsdMicros: topModels.costUsdMicros,
          models: sql<number>`0`,
          groups: sql<number>`0`,
        })
        .from(topModels),
    )
    .unionAll(
      db
        .select({
          part: sql<"total" | "model" | "pair">`'pair'`,
          model: topPairs.model,
          effort: topPairs.effort,
          requests: topPairs.requests,
          failures: topPairs.failures,
          costUsdMicros: topPairs.costUsdMicros,
          models: sql<number>`0`,
          groups: sql<number>`0`,
        })
        .from(topPairs),
    )
    .all();
  const rowsOf = (part: (typeof rows)[number]["part"]) =>
    rows.filter((row) => row.part === part);
  return {
    models: rowsOf("model").map(
      ({ model, requests, failures, costUsdMicros }) => ({
        model,
        requests,
        failures,
        costUsdMicros,
      }),
    ),
    byEffort: rowsOf("pair").map(
      ({ model, effort, requests, failures, costUsdMicros }) => ({
        model,
        effort,
        requests,
        failures,
        costUsdMicros,
      }),
    ),
    // 全体の合計は、いつも1行ある。型の上で行がないことを考えずに済むよう、畳み込む。
    totals: rowsOf("total").reduce<MetricsInput["modelCalls"]["totals"]>(
      (_, { models: names, groups, requests, failures, costUsdMicros }) => ({
        models: names,
        groups,
        requests,
        failures,
        costUsdMicros,
      }),
      { models: 0, groups: 0, requests: 0, failures: 0, costUsdMicros: null },
    ),
  };
}

// 監査ごとの、すべての指摘の観点と段と、見直した PR のレビューが見た観点。指摘のない監査も返す。報告が確定した時刻(実行を終えた時刻)で期間に入れる。
// 提案に当たった記録(`audit_proposal_sightings`)からは数えない。提案が「なし」の指摘と、読めなかった指摘が、記録にないためである。
// やり直しで報告が書き直された監査は、最新の報告だけを読む。同じ指摘を、二重に数えないためである。
// 報告を読み戻せない監査は、入れない。ほかの数字を読めなくしないよう、投げない。
function readAuditAspects(
  db: AppDatabase,
  period: MetricsPeriod,
  scope: MetricsScope,
): MetricsInput["auditAspects"] {
  const later = alias(runs, "later_runs");
  const rows = db
    .select({ report: runs.report, reviewedRunId: audits.runId })
    .from(audits)
    .innerJoin(runs, eq(runs.workItemId, audits.workItemId))
    .where(
      and(
        within(runs.finishedAt, period),
        isNotNull(runs.report),
        runInScope(runs.id, scope),
        notExists(
          db
            .select({ id: later.id })
            .from(later)
            .where(
              and(
                eq(later.workItemId, runs.workItemId),
                isNotNull(later.report),
                sql`(${later.startedAt}, ${later.attempt}) > (${runs.startedAt}, ${runs.attempt})`,
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(runs.startedAt), asc(runs.id))
    .all();
  const reviewedRunIds = rows.map((row) => row.reviewedRunId);
  const reviews = readReviewsOfRuns(db, reviewedRunIds);
  const picked = readPickedAspectsOfRuns(db, reviewedRunIds);
  return rows.flatMap((row) => {
    const stored = parseStoredReport(row.report);
    return stored.kind === "report"
      ? [
          {
            findings: stored.report.findings.map(({ body }) => ({
              aspect: auditFindingAspectOf(body),
              stage: auditFindingStageOf(body),
            })),
            reviews: reviews.get(row.reviewedRunId) ?? [],
            picked: picked.get(row.reviewedRunId) ?? [],
          },
        ]
      : [];
  });
}

// PR を作った実行ごとの、その PR の、PR 前と PR 後のレビューが見た観点。記録した期間は問わない。
// PR 前のレビューは、連なりのすべての実行から読む(`inChain`)。見送ったレビューは、始めていないので入れない。
// 報告を残さずに終えたレビューは、何を選んだかの記録がないことがあるので、何を見たかを言えないレビュー(null)にする。
// レビューのタスクを完全に消した PR は、レビューの記録が残っていないので、何を見たかを言えないレビュー(null)を1つ入れる。
// ただし、PR の記録が別のタスクを指していれば(消した後にラベルを付け直したなど)、消したことが記録に残らないので、見分けられない。
// PR を作った実行が消えていれば、鍵がない。
function readReviewsOfRuns(
  db: AppDatabase,
  runIds: readonly string[],
): ReadonlyMap<string, AuditReading["reviews"]> {
  const read = new Map<string, AuditReading["reviews"]>();
  // 空の `IN ()` は書けないので、読まずに返す。
  if (runIds.length === 0) return read;
  const add = (runId: string, aspects: AuditReading["reviews"][number]) =>
    read.set(runId, [...(read.get(runId) ?? []), aspects]);

  for (const row of db
    .select({ runId: creationRuns.id, review: prePrReviews })
    .from(creationRuns)
    .innerJoin(chainRuns, inChain())
    .innerJoin(prePrReviews, eq(prePrReviews.runId, chainRuns.id))
    .where(inArray(creationRuns.id, [...runIds]))
    .orderBy(asc(prePrReviews.createdAt), sql`${prePrReviews}.rowid`)
    .all()) {
    const aspects = aspectsReadBeforePullRequest(recordOf(row.review));
    if (aspects !== undefined) add(row.runId, aspects);
  }

  for (const row of db
    .select({
      runId: creationRuns.id,
      disposition: githubPullRequests.disposition,
      reviewItemId: githubPullRequests.workItemId,
      reviewId: pullRequestReviews.id,
      report: postRuns.reviewReport,
    })
    .from(creationRuns)
    .innerJoin(githubPullRequests, madePullRequest())
    .leftJoin(
      pullRequestReviews,
      eq(pullRequestReviews.githubNodeId, githubPullRequests.githubNodeId),
    )
    .leftJoin(postRuns, eq(postRuns.id, pullRequestReviews.runId))
    .where(inArray(creationRuns.id, [...runIds]))
    .orderBy(asc(postRuns.startedAt), asc(postRuns.id))
    .all()) {
    // 断った PR も、結ぶタスクを持たない。レビューしていないので、消したことにはしない。
    // 前のタスクのレビューは残っていることがあるので、報告も続けて読む。
    if (row.disposition === "added" && row.reviewItemId === null) {
      add(row.runId, null);
    }
    if (row.reviewId === null) continue;
    const stored = parseStoredReviewReport(row.report);
    add(
      row.runId,
      stored.kind === "report" ? aspectsReadOf(stored.report) : null,
    );
  }
  return read;
}

// PR を作った実行ごとの、PR 前のレビューが読み手に割り振った観点。読み終えたかは問わない。
// 報告に残るのは、読み終えた観点だけである。選んだのに読み終えなかった観点を、選ばなかった観点と分けるために読む。
function readPickedAspectsOfRuns(
  db: AppDatabase,
  runIds: readonly string[],
): ReadonlyMap<string, AuditReading["picked"]> {
  const picked = new Map<string, AuditReading["picked"]>();
  // 空の `IN ()` は書けないので、読まずに返す。
  if (runIds.length === 0) return picked;
  for (const row of db
    .select({ runId: creationRuns.id, aspects: prePrReviewReaders.aspects })
    .from(creationRuns)
    .innerJoin(chainRuns, inChain())
    .innerJoin(prePrReviewReaders, eq(prePrReviewReaders.runId, chainRuns.id))
    .where(inArray(creationRuns.id, [...runIds]))
    .all()) {
    picked.set(row.runId, [
      ...(picked.get(row.runId) ?? []),
      ...readAspects(row.aspects),
    ]);
  }
  return picked;
}

// PR 前のレビューのまとめ役ごとの、落とした指摘の観点。レビューを記録した時刻で期間に入れる。
// 終えていないまとめ役と、読み戻せない記録は、入れない。ほかの数字を読めなくしないよう、投げない。
function readDroppedAspects(
  db: AppDatabase,
  period: MetricsPeriod,
  scope: MetricsScope,
): MetricsInput["droppedAspects"] {
  return db
    .select({ dropped: prePrReviewCoordinations.dropped })
    .from(prePrReviewCoordinations)
    .innerJoin(
      prePrReviews,
      and(
        eq(prePrReviews.runId, prePrReviewCoordinations.runId),
        eq(prePrReviews.headSha, prePrReviewCoordinations.headSha),
      ),
    )
    .innerJoin(runs, eq(runs.id, prePrReviews.runId))
    .innerJoin(workItems, eq(workItems.id, runs.workItemId))
    .where(
      and(
        within(prePrReviews.createdAt, period),
        IMPLEMENTATION_ONLY,
        runInScope(runs.id, scope),
      ),
    )
    .orderBy(asc(prePrReviews.createdAt), sql`${prePrReviews}.rowid`)
    .all()
    .flatMap((row) => {
      const dropped = parseStoredDroppedFindings(row.dropped);
      return dropped === undefined
        ? []
        : [dropped.map(({ finding }) => finding.aspect)];
    });
}

// 期間の並びの、期間ごとに読むもの。期間の数字と、区切りごとの数字が、同じものを使う。
// 期間が増えても、問い合わせの数は増えない。全部を1回ずつ読んでから、期間に分ける。
// 変更の要約と、実行のタスクは、期間だけの欄が使うので、使うときだけ返す。
function sharedReader(
  db: AppDatabase,
  periods: readonly MetricsPeriod[],
  scope: MetricsScope,
  options: { readonly summaries: boolean; readonly items: boolean },
): (period: MetricsPeriod, index: number) => SeriesMetricsInput {
  const pullRequests = readPullRequests(db, periods, scope, options);
  const startedRuns = readStartedRuns(db, periods, scope, options);
  const retryCount = countRetries(db, periods, scope);
  const mergedItemRuns = readMergedItemRuns(db, periods, scope);
  const reviews = readReviews(db, periods, scope, options);
  const handedOffFindings = readHandedOffFindings(db, periods, scope);
  const spending = readSpending(db, periods, scope);
  const failures = readFailures(db, periods);
  return (period, index) => ({
    pullRequests: pullRequests(index),
    startedRuns: startedRuns(index),
    retryCount: retryCount(index),
    mergedItemRuns: mergedItemRuns(index),
    reviews: reviews(index),
    handedOffFindings: handedOffFindings(index),
    spending: spending(index),
    failures: failures(index, period),
  });
}

/**
 * SQLite から期間の数字の計算に使うものを読む `MetricsSource` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 計算に使うものを読む ports。
 */
export function createSqliteMetricsSource(db: AppDatabase): MetricsSource {
  const errors = createSqliteInternalErrorStore(db);
  return {
    read(period, scope = {}) {
      const shared = sharedReader(db, [period], scope, {
        summaries: true,
        items: true,
      })(period, 0);
      return {
        ...shared,
        prePrReviews: {
          records: readPrePrRecords(db, period, scope),
          atPullRequests: readPrePrRecordsOfRuns(
            db,
            shared.pullRequests.map((pr) => pr.runId),
          ),
          pairs: readPrePrPairs(db, period, scope),
        },
        modelCalls: readModelCalls(db, period, scope),
        sendBacks: readSendBacks(db, period, scope),
        auditAspects: readAuditAspects(db, period, scope),
        droppedAspects: readDroppedAspects(db, period, scope),
        internalErrorCounts: errors.countIn(period),
      };
    },
    readSeries: (periods, scope = {}) =>
      // 空の並びは、端のない期間になり、すべてを読んでしまうので、読まずに返す。
      periods.length === 0
        ? []
        : periods.map(
            sharedReader(db, periods, scope, {
              summaries: false,
              items: false,
            }),
          ),
    repositories: () =>
      db
        .selectDistinct({ name: runs.repository })
        .from(runs)
        .orderBy(asc(runs.repository))
        .all()
        .map(({ name }) => name),
  };
}
