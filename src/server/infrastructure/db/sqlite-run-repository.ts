import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  max,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { z } from "zod";

import type {
  AnsweredRevision,
  InReviewRun,
  NewContinuationRun,
  NewGateRedoRun,
  NewRevisionRun,
  NewRun,
  PausedRun,
  RevisingRun,
  Run,
  RunChanges,
  RunRepository,
  RunSummary,
} from "@/server/application/ports/run-repository";
import { type ChangeSummary, hasCaution } from "@/server/domain/change-summary";
import { storedDecisionEntry } from "@/server/domain/decision-entry";
import { isFlowPattern } from "@/server/domain/flow-pattern";
import {
  GATE_DOCUMENTS,
  type GateDocument,
} from "@/server/domain/gate-document";
import type { Spend } from "@/server/domain/review-readers";
import {
  isCloseReason,
  isFailureKind,
  isPauseReason,
  isRunPhase,
  isRunResult,
} from "@/server/domain/run";
import { isRunPlaceKind } from "@/server/domain/run-place";
import { type LimitStop, readLimitStop } from "@/server/domain/stage-limits";
import { isWorkItemKind } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";
import {
  parseStoredAutoReview,
  stringifyAutoReview,
} from "@/server/infrastructure/auto-review-record";
import {
  parseStoredChangeSummary,
  stringifyChangeSummary,
} from "@/server/infrastructure/change-summary";
import { readConflictResolutions } from "@/server/infrastructure/db/conflict-resolution-reads";
import { parseJsonColumn } from "@/server/infrastructure/db/json-column";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { readRevisionPushes } from "@/server/infrastructure/db/revision-push-reads";
import {
  runLaunches,
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import {
  parseStoredReport,
  stringifyReport,
} from "@/server/infrastructure/investigation-report";
import {
  parseStoredReviewReport,
  stringifyReviewReport,
} from "@/server/infrastructure/review-report";

// 読み戻す列。`work_items` を結ぶ問い合わせでも、`runs` の列だけを読むため、名指しする。
const RUN_COLUMNS = {
  id: runs.id,
  workItemId: runs.workItemId,
  attempt: runs.attempt,
  repository: runs.repository,
  repositoryId: runs.repositoryId,
  branch: runs.branch,
  startedAt: runs.startedAt,
  startSha: runs.startSha,
  phase: runs.phase,
  fixCount: runs.fixCount,
  result: runs.result,
  failureKind: runs.failureKind,
  failureDetail: runs.failureDetail,
  limitStop: runs.limitStop,
  failedCheck: runs.failedCheck,
  finishedAt: runs.finishedAt,
  activeMs: runs.activeMs,
  costUsd: runs.costUsd,
  fixStageSpent: runs.fixStageSpent,
  sessionId: runs.sessionId,
  prNumber: runs.prNumber,
  prUrl: runs.prUrl,
  extensions: runs.extensions,
  pauseReason: runs.pauseReason,
  pausedAt: runs.pausedAt,
  resumeAt: runs.resumeAt,
  resumeRequestedAt: runs.resumeRequestedAt,
  pausedMs: runs.pausedMs,
  defaultBranch: runs.defaultBranch,
  heldSha: runs.heldSha,
  heldAt: runs.heldAt,
  pushAllowedSha: runs.pushAllowedSha,
  pushAllowedAt: runs.pushAllowedAt,
  pushAllowedEntry: runs.pushAllowedEntry,
  closeReason: runs.closeReason,
  closeEntry: runs.closeEntry,
  humanCommitCount: runs.humanCommitCount,
  originRunId: runs.originRunId,
  continuesRunId: runs.continuesRunId,
  baseSha: runs.baseSha,
  targetSha: runs.targetSha,
  conflictHeadSha: runs.conflictHeadSha,
  placeKind: runs.placeKind,
  pushedSha: runs.pushedSha,
  extensionRepository: runs.extensionRepository,
  extensionSha: runs.extensionSha,
  pattern: runs.pattern,
  commitSignature: runs.commitSignature,
  recording: runs.recording,
  report: runs.report,
  reviewReport: runs.reviewReport,
  changeSummary: runs.changeSummary,
  autoReviewReasons: runs.autoReviewReasons,
};

// 一覧の行が使う列。調査報告とレビュー報告は、長い JSON なので、読まない。変更の要約も、一覧の行が使わないので読まない(`RunSummary`)。
const {
  report: _report,
  reviewReport: _reviewReport,
  changeSummary: _changeSummary,
  autoReviewReasons: _autoReviewReasons,
  ...RUN_SUMMARY_COLUMNS
} = RUN_COLUMNS;

type RunRow = Omit<
  Run,
  | "phase"
  | "result"
  | "failureKind"
  | "limitStop"
  | "fixStageSpent"
  | "pauseReason"
  | "closeReason"
  | "closeEntry"
  | "pushAllowedEntry"
  | "pattern"
  | "placeKind"
  | "report"
  | "reportUnreadable"
  | "reviewReport"
  | "reviewReportUnreadable"
  | "changeSummary"
  | "autoReviewReasons"
> & {
  readonly report: string | null;
  readonly reviewReport: string | null;
  readonly changeSummary: string | null;
  readonly autoReviewReasons: string | null;
  readonly phase: string;
  readonly result: string;
  readonly failureKind: string | null;
  readonly limitStop: string | null;
  readonly fixStageSpent: string | null;
  readonly pauseReason: string | null;
  readonly closeReason: string | null;
  readonly closeEntry: string | null;
  readonly pushAllowedEntry: string | null;
  readonly pattern: string | null;
  readonly placeKind: string | null;
};

/**
 * ファクトリーが PR に最後に push したコミットを読む。
 *
 * PR を作った実行と、その PR への修正の実行のうち、push した実行の最後のものを選ぶ。
 * 指摘を渡す保存先が、トランザクションの中で同じ決まりを使うので、接続の代わりにトランザクションも受ける。
 *
 * @param source 接続か、トランザクション。
 * @param originRunId PR を作った実行の ID。
 * @returns push したコミット。記録がなければ null。
 */
export function readLastPushedSha(
  source: Pick<AppDatabase, "select">,
  originRunId: string,
): string | null {
  const row = source
    .select({ pushedSha: runs.pushedSha })
    .from(runs)
    .where(
      and(
        or(eq(runs.id, originRunId), eq(runs.originRunId, originRunId)),
        isNotNull(runs.pushedSha),
      ),
    )
    .orderBy(desc(runs.startedAt), desc(runs.attempt))
    .get();
  return row?.pushedSha ?? null;
}

// 段階、結果、失敗の種類、一時停止の理由、閉じた理由、パターン、動いた場所は、DB では検査しない文字列なので、読み戻すときに確かめる。
// 不正な値の行を黙って飛ばさず、行の ID を付けて止める。
// タスクの最新の実行は、開始の新しい順、回数の大きい順の先頭(`listByWorkItem`)。同じタスクに、それより新しい実行がない実行を選ぶ条件。
export function isLatestRunOfItem(db: AppDatabase) {
  const newer = alias(runs, "newer_runs");
  return notExists(
    db
      .select({ id: newer.id })
      .from(newer)
      .where(
        and(
          eq(newer.workItemId, runs.workItemId),
          or(
            gt(newer.startedAt, runs.startedAt),
            and(
              eq(newer.startedAt, runs.startedAt),
              gt(newer.attempt, runs.attempt),
            ),
          ),
        ),
      ),
  );
}

const SPEND_SCHEMA = z.object({
  costUsd: z.number().nonnegative(),
  activeMs: z.number().nonnegative(),
});

// 読めない値は、まだ使っていないものとする。記録の行を読めなくしないため。
function readSpend(value: unknown): Spend | null {
  return SPEND_SCHEMA.safeParse(value).data ?? null;
}

// 今の値の一覧にない値を持つ列の名前。エラーの文に使う。
function invalidFieldsOf({
  phase,
  result,
  failureKind,
  pauseReason,
  closeReason,
  pattern,
  placeKind,
}: Pick<
  RunRow,
  | "phase"
  | "result"
  | "failureKind"
  | "pauseReason"
  | "closeReason"
  | "pattern"
  | "placeKind"
>): readonly string[] {
  return [
    ...(isRunPhase(phase) ? [] : ["phase"]),
    ...(isRunResult(result) ? [] : ["result"]),
    ...(failureKind === null || isFailureKind(failureKind)
      ? []
      : ["failureKind"]),
    ...(pauseReason === null || isPauseReason(pauseReason)
      ? []
      : ["pauseReason"]),
    ...(closeReason === null || isCloseReason(closeReason)
      ? []
      : ["closeReason"]),
    ...(pattern === null || isFlowPattern(pattern) ? [] : ["pattern"]),
    ...(placeKind === null || isRunPlaceKind(placeKind) ? [] : ["placeKind"]),
  ];
}

function toRunSummary(
  row: Omit<
    RunRow,
    "report" | "reviewReport" | "changeSummary" | "autoReviewReasons"
  >,
): RunSummary {
  const {
    phase,
    result,
    failureKind,
    pauseReason,
    closeReason,
    pattern,
    placeKind,
  } = row;
  if (
    isRunPhase(phase) &&
    isRunResult(result) &&
    (failureKind === null || isFailureKind(failureKind)) &&
    (pauseReason === null || isPauseReason(pauseReason)) &&
    (closeReason === null || isCloseReason(closeReason)) &&
    (pattern === null || isFlowPattern(pattern)) &&
    (placeKind === null || isRunPlaceKind(placeKind))
  ) {
    return {
      ...row,
      phase,
      result,
      failureKind,
      limitStop: readLimitStop(parseJsonColumn(row.limitStop)),
      fixStageSpent: readSpend(parseJsonColumn(row.fixStageSpent)),
      pauseReason,
      closeReason,
      closeEntry: storedDecisionEntry(row.closeEntry),
      pushAllowedEntry: storedDecisionEntry(row.pushAllowedEntry),
      pattern,
      placeKind,
    };
  }
  const reasons = invalidFieldsOf(row)
    .map((field) => `${field} invalid_value`)
    .join(", ");
  throw new Error(`Invalid run row ${row.id}: ${reasons}`);
}

// 保存した変更の要約を読む。読み戻せなければ null にし、記録の1行を `logged` に覚え、1回だけ `console.error` に書く。
function readSummary(
  row: { readonly id: string; readonly changeSummary: string | null },
  logged: Set<string>,
): ChangeSummary | null {
  const stored = parseStoredChangeSummary(row.changeSummary);
  if (stored.kind === "unreadable" && !logged.has(row.id)) {
    logged.add(row.id);
    console.error(`Unreadable change summary in run ${row.id}`);
  }
  return stored.kind === "summary" ? stored.summary : null;
}

// 読み戻せない報告は、その実行の記録の1行を `logged` に覚え、1回だけ `console.error` に書く。読み直しのたびには書かない。
function readRun(row: RunRow, logged: Set<string>): Run {
  const stored = parseStoredReport(row.report);
  if (stored.kind === "unreadable" && !logged.has(row.id)) {
    logged.add(row.id);
    // 報告の中身は、エージェントが書いた文なので、記録しない。実行の ID だけを書く。
    console.error(`Unreadable investigation report in run ${row.id}`);
  }
  const storedReview = parseStoredReviewReport(row.reviewReport);
  if (storedReview.kind === "unreadable" && !logged.has(row.id)) {
    logged.add(row.id);
    console.error(`Unreadable review report in run ${row.id}`);
  }
  const { autoReviewReasons, ...rest } = row;
  return {
    ...toRunSummary(rest),
    // 読み戻せない報告は、その実行の報告なしにし、読み戻せなかったことの印を立てる。ほかの実行と一覧を、読めなくしないため。
    report: stored.kind === "report" ? stored.report : null,
    reportUnreadable: stored.kind === "unreadable",
    reviewReport: storedReview.kind === "report" ? storedReview.report : null,
    reviewReportUnreadable: storedReview.kind === "unreadable",
    // 読み戻せない要約は、その実行の要約なしにする。記録だけの値なので、読めなかった印は持たない。
    changeSummary: readSummary(row, logged),
    // 読み戻せない理由も、自動で頼んだ記録なしにする。
    autoReviewReasons: parseStoredAutoReview(autoReviewReasons),
  };
}

// 小さな値を、JSON の文字列にする。
function toJson(value: LimitStop | Spend | null): string | null {
  return value === null ? null : JSON.stringify(value);
}

/**
 * 実行に書く変更を、列の値にする。調査報告とレビュー報告と変更の要約は、JSON の文字列にする。
 *
 * 実行を書き換える3か所(ここと、タスクの状態と一緒に書く保存先の2か所)が使う。
 *
 * @param changes 書き換える列。送らなかった列は含めない。
 */
export function toRunSet(changes: RunChanges) {
  const {
    report,
    reviewReport,
    changeSummary,
    autoReviewReasons,
    limitStop,
    fixStageSpent,
    ...rest
  } = changes;
  return {
    ...rest,
    ...(limitStop === undefined ? {} : { limitStop: toJson(limitStop) }),
    ...(fixStageSpent === undefined
      ? {}
      : { fixStageSpent: toJson(fixStageSpent) }),
    ...(report === undefined ? {} : { report: stringifyReport(report) }),
    ...(reviewReport === undefined
      ? {}
      : { reviewReport: stringifyReviewReport(reviewReport) }),
    ...(changeSummary === undefined
      ? {}
      : { changeSummary: stringifyChangeSummary(changeSummary) }),
    ...(autoReviewReasons === undefined
      ? {}
      : { autoReviewReasons: stringifyAutoReview(autoReviewReasons) }),
  };
}

/**
 * 足す実行の行の値を返す。段階は `preparing`、結果は `running` で始め、数は 0、ほかの値は空にする。
 *
 * PR を作る実行も、修正の実行も、続きの実行も、同じ始め方にする。実行を足す3か所(ここと、修正を始める保存先と、続きを始める保存先)が使う。
 *
 * @param run 実行を始めるときに決まる値。
 */
export function newRunRow(run: NewRun | NewRevisionRun | NewContinuationRun) {
  return {
    ...run,
    phase: "preparing",
    fixCount: 0,
    result: "running",
    activeMs: 0,
    costUsd: 0,
    pausedMs: 0,
  };
}

/**
 * 要件か設計のやり直しで足す実行の行の値を返す。
 *
 * 文書の段階から始める、一時停止の実行である。「再開」を押した時刻を持つので、ファクトリーが、ほかの再開と同じに、枠が空いたら始める。
 * 一時停止の理由は、文書のやり直し(`requirements_redo`、`design_redo`)にする。人が再開を押した実行ではなく、始まるのを待っている実行だと、画面が言えるようにするため。
 * 準備は、前の実行が終えているので、段階は文書の段階から始め、数は 0 にする。
 *
 * @param document やり直す文書。
 * @param run 実行を始めるときに決まる値。
 * @param at やり直しを頼んだ時刻。止めた時刻と、「再開」を押した時刻になる。
 */
export function gateRedoRunRow(
  document: GateDocument,
  run: NewGateRedoRun,
  at: Date,
) {
  return {
    ...run,
    phase: GATE_DOCUMENTS[document].phase,
    fixCount: 0,
    result: "paused",
    activeMs: 0,
    costUsd: 0,
    pausedMs: 0,
    pauseReason: GATE_DOCUMENTS[document].redoReason,
    pausedAt: at,
    resumeRequestedAt: at,
  };
}

/**
 * SQLite に保存する `RunRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 実行の記録の保存先。
 */
export function createSqliteRunRepository(db: AppDatabase): RunRepository {
  // 読み戻せなかった報告の実行の ID。1つの保存先につき、実行ごとに1回だけ記録する。
  const logged = new Set<string>();
  const toRun = (row: RunRow): Run => readRun(row, logged);
  // PR の本文の控えを持つ実行を、新しい順に返す。PR を作った実行と、その PR への修正の実行である。
  const bodyRows = (originRunId: string) =>
    db
      .select({ prBody: runs.prBody, pushedSha: runs.pushedSha })
      .from(runs)
      .where(
        and(
          or(eq(runs.id, originRunId), eq(runs.originRunId, originRunId)),
          isNotNull(runs.prBody),
        ),
      )
      .orderBy(desc(runs.startedAt), desc(runs.attempt))
      .all();
  return {
    add(run) {
      db.insert(runs).values(newRunRow(run)).run();
    },

    findById(id) {
      const row = db
        .select(RUN_COLUMNS)
        .from(runs)
        .where(eq(runs.id, id))
        .get();
      return row === undefined ? undefined : toRun(row);
    },

    findRunning() {
      const row = db
        .select(RUN_COLUMNS)
        .from(runs)
        .where(eq(runs.result, "running"))
        .orderBy(asc(runs.startedAt), asc(runs.id))
        .get();
      return row === undefined ? undefined : toRun(row);
    },

    listRunning() {
      return db
        .select(RUN_COLUMNS)
        .from(runs)
        .where(eq(runs.result, "running"))
        .orderBy(asc(runs.startedAt), asc(runs.id))
        .all()
        .map(toRun);
    },

    listPaused() {
      // 自動の再開の回数は、状態の履歴の行から数える。再開と同じトランザクションで書く行なので、ずれない。
      // 実行の ID の索引で結ぶので、一時停止の実行が数件のうちは、1回の読みで済む。
      const resumeReason: StatusChangeReason = "factory_stopped_resume";
      return db
        .select({
          ...RUN_COLUMNS,
          autoResumes: count(workItemStatusChanges.id),
          lastRequestedModel: sql<string | null>`(${db
            .select({ requestedModel: runLaunches.requestedModel })
            .from(runLaunches)
            .where(eq(runLaunches.runId, runs.id))
            .orderBy(desc(runLaunches.id))
            .limit(1)})`,
        })
        .from(runs)
        .leftJoin(
          workItemStatusChanges,
          and(
            eq(workItemStatusChanges.runId, runs.id),
            eq(workItemStatusChanges.reason, resumeReason),
          ),
        )
        .where(eq(runs.result, "paused"))
        .groupBy(runs.id)
        .orderBy(asc(runs.startedAt), asc(runs.id))
        .all()
        .map(({ autoResumes, lastRequestedModel, ...row }): PausedRun => ({
          ...toRun(row),
          autoResumes,
          lastRequestedModel,
        }));
    },

    listRecentlyFinished(limit) {
      // `finished_at` に index はないので、表を端から調べる。
      // 実行は1回に数分から数十分かかり、1日に数十行しか増えないので、数万行になるまでは、調べる時間は気にならない。
      // 呼ぶ側(`createRecentFinishedRuns`)も、実行が終わるまで読み直さない。
      // 表が大きくなったら、`finished_at` に index を足す。それで、新しい順の先頭だけを読めるようになる。
      return db
        .select(RUN_COLUMNS)
        .from(runs)
        .where(and(isNotNull(runs.finishedAt), isNull(runs.originRunId)))
        .orderBy(desc(runs.finishedAt), desc(runs.id))
        .limit(limit)
        .all()
        .map(toRun);
    },

    listByWorkItem(workItemId) {
      return db
        .select(RUN_COLUMNS)
        .from(runs)
        .where(eq(runs.workItemId, workItemId))
        .orderBy(desc(runs.startedAt), desc(runs.attempt))
        .all()
        .map(toRun);
    },

    listLatest(workItemIds) {
      // 空の `IN ()` は書けないので、読まずに返す。
      if (workItemIds.length === 0) return new Map();
      // タスクごとの最大の回数を1回の集計で求め、その回数の実行だけを結ぶ。
      const latest = db
        .select({
          workItemId: runs.workItemId,
          attempt: max(runs.attempt).as("latest_attempt"),
        })
        .from(runs)
        .where(inArray(runs.workItemId, workItemIds))
        .groupBy(runs.workItemId)
        .as("latest");
      const rows = db
        .select(RUN_SUMMARY_COLUMNS)
        .from(runs)
        .innerJoin(
          latest,
          and(
            eq(runs.workItemId, latest.workItemId),
            eq(runs.attempt, latest.attempt),
          ),
        )
        .orderBy(asc(runs.workItemId), asc(runs.id))
        .all()
        .map(toRunSummary);
      // DB は、同じタスクで回数が同じ実行を防がない。そのときは、ID の順で後の実行を返す。
      // 並びを ID の昇順に決めてあり、Map は同じキーの後の値で上書きするので、呼ぶたびに同じ実行になる。
      return new Map(rows.map((run) => [run.workItemId, run]));
    },

    listCautioned(workItemIds) {
      if (workItemIds.length === 0) return new Set();
      const rows = db
        .select({
          id: runs.id,
          workItemId: runs.workItemId,
          prNumber: runs.prNumber,
          changeSummary: runs.changeSummary,
        })
        .from(runs)
        .where(inArray(runs.workItemId, workItemIds))
        // タスクごとの並びは、`listByWorkItem` と同じである。
        .orderBy(desc(runs.startedAt), desc(runs.attempt))
        .all();
      // タスクごとの、今の PR の番号。最初に現れる行が、いちばん新しい実行である。
      const current = new Map<string, number | null>();
      const summaries = new Map<string, ChangeSummary>();
      for (const row of rows) {
        if (!current.has(row.workItemId)) {
          current.set(row.workItemId, row.prNumber);
        }
        const prNumber = current.get(row.workItemId);
        if (prNumber === null || row.prNumber !== prNumber) continue;
        if (summaries.has(row.workItemId)) continue;
        const summary = readSummary(row, logged);
        if (summary !== null) summaries.set(row.workItemId, summary);
      }
      return new Set(
        [...summaries]
          .filter(([, summary]) => hasCaution(summary))
          .map(([workItemId]) => workItemId),
      );
    },

    countByWorkItem(workItemId) {
      // 集計は常に1行を返す。型の上で行がないことを考えずに済むよう、合計する。
      return db
        .select({ total: count() })
        .from(runs)
        .where(eq(runs.workItemId, workItemId))
        .all()
        .reduce((sum, row) => sum + row.total, 0);
    },

    listPullRequestCreations(repository, prNumber) {
      // PR の番号の索引(`runs_pr_number_idx`)で絞る。リポジトリは、行ごとに表記で絞り、実行が持つ GitHub の ID(`repository_id`)は、返して、呼ぶ側が照らす。
      // 開いているレビューのタスクの詳細は、見ている間5秒ごとに読み直すので、その回ごとに、この問い合わせが流れる。
      return db
        .select({
          runId: runs.id,
          workItemId: runs.workItemId,
          repositoryId: runs.repositoryId,
          pushedSha: runs.pushedSha,
        })
        .from(runs)
        .where(
          and(
            isNull(runs.originRunId),
            eq(runs.prNumber, prNumber),
            eq(
              sql<string>`lower(${runs.repository})`,
              repository.toLowerCase(),
            ),
          ),
        )
        .orderBy(desc(runs.startedAt), desc(runs.id))
        .all();
    },

    listConflictResolutions: (repository, prNumber) =>
      readConflictResolutions(db, repository, prNumber),

    listRevisionPushes: (repository, prNumber) =>
      readRevisionPushes(db, repository, prNumber),

    hasOtherOnBranch(runId, repository, branch) {
      return (
        db
          .select({ id: runs.id })
          .from(runs)
          .where(
            and(
              ne(runs.id, runId),
              // `runId` の修正の実行は、同じ作業のフォルダとブランチを使うので、ほかの実行に数えない。
              or(isNull(runs.originRunId), ne(runs.originRunId, runId)),
              // `runId` の作業のフォルダを使う、続きの実行と、その PR への修正の実行も同じ。
              or(isNull(runs.continuesRunId), ne(runs.continuesRunId, runId)),
              eq(runs.repository, repository),
              eq(runs.branch, branch),
            ),
          )
          .limit(1)
          .get() !== undefined
      );
    },

    lastPushedSha: (originRunId) => readLastPushedSha(db, originRunId),

    prBodies(originRunId) {
      return bodyRows(originRunId)
        .map((row) => row.prBody)
        .filter((body): body is string => body !== null);
    },

    prBodyHead(originRunId) {
      return bodyRows(originRunId)[0]?.pushedSha ?? null;
    },

    pushedAfter(originRunId, runId) {
      const self = db
        .select({ startedAt: runs.startedAt, attempt: runs.attempt })
        .from(runs)
        .where(eq(runs.id, runId))
        .get();
      if (self === undefined) return false;
      return (
        db
          .select({ id: runs.id })
          .from(runs)
          .where(
            and(
              or(eq(runs.id, originRunId), eq(runs.originRunId, originRunId)),
              ne(runs.id, runId),
              isNotNull(runs.pushedSha),
              or(
                gt(runs.startedAt, self.startedAt),
                and(
                  eq(runs.startedAt, self.startedAt),
                  gt(runs.attempt, self.attempt),
                ),
              ),
            ),
          )
          .limit(1)
          .get() !== undefined
      );
    },

    pushedSince(originRunId, at) {
      return (
        db
          .select({ id: runs.id })
          .from(runs)
          .where(
            and(
              or(eq(runs.id, originRunId), eq(runs.originRunId, originRunId)),
              isNotNull(runs.pushedSha),
              gt(runs.startedAt, at),
            ),
          )
          .limit(1)
          .get() !== undefined
      );
    },

    pushedShas(originRunId) {
      return db
        .selectDistinct({ pushedSha: runs.pushedSha })
        .from(runs)
        .where(
          and(
            or(eq(runs.id, originRunId), eq(runs.originRunId, originRunId)),
            isNotNull(runs.pushedSha),
          ),
        )
        .all()
        .map((row) => row.pushedSha)
        .filter((sha): sha is string => sha !== null);
    },

    targetShas(originRunId) {
      return db
        .selectDistinct({ targetSha: runs.targetSha })
        .from(runs)
        .where(
          and(eq(runs.originRunId, originRunId), isNotNull(runs.targetSha)),
        )
        .all()
        .map((row) => row.targetSha)
        .filter((sha): sha is string => sha !== null);
    },

    update(id, changes) {
      // drizzle は、書く列が1つもない更新を例外にする。行があるかだけを答える。
      if (Object.values(changes).every((value) => value === undefined)) {
        return (
          db.select({ id: runs.id }).from(runs).where(eq(runs.id, id)).get() !==
          undefined
        );
      }
      return (
        db
          .update(runs)
          .set(toRunSet(changes))
          .where(eq(runs.id, id))
          .returning({ id: runs.id })
          .all().length > 0
      );
    },

    listInReview() {
      return db
        .select({ ...RUN_COLUMNS, workItemKind: workItems.kind })
        .from(runs)
        .innerJoin(workItems, eq(workItems.id, runs.workItemId))
        .where(
          and(
            eq(runs.result, "succeeded"),
            isNotNull(runs.prNumber),
            isNull(runs.originRunId),
            eq(workItems.status, "in_review"),
          ),
        )
        .orderBy(desc(runs.startedAt), asc(runs.id))
        .all()
        .map(({ workItemKind, ...row }): InReviewRun => {
          const run = toRun(row);
          if (!isWorkItemKind(workItemKind)) {
            throw new Error(
              `Invalid work item row ${run.workItemId}: kind invalid_value`,
            );
          }
          return { ...run, workItemKind };
        });
    },

    listRevising() {
      return db
        .select({ ...RUN_COLUMNS, workItemKind: workItems.kind })
        .from(runs)
        .innerJoin(workItems, eq(workItems.id, runs.workItemId))
        .where(
          and(
            isNotNull(runs.originRunId),
            inArray(runs.result, ["running", "paused"]),
            inArray(workItems.status, ["running", "paused"]),
          ),
        )
        .orderBy(asc(runs.startedAt), asc(runs.id))
        .all()
        .map(({ workItemKind, ...row }): RevisingRun => {
          const run = toRun(row);
          if (!isWorkItemKind(workItemKind)) {
            throw new Error(
              `Invalid work item row ${run.workItemId}: kind invalid_value`,
            );
          }
          return { ...run, workItemKind };
        });
    },

    listReported() {
      return db
        .select(RUN_COLUMNS)
        .from(runs)
        .innerJoin(workItems, eq(workItems.id, runs.workItemId))
        .where(
          and(
            eq(runs.result, "succeeded"),
            eq(workItems.status, "reported"),
            isNull(workItems.deletedAt),
            isLatestRunOfItem(db),
          ),
        )
        .orderBy(desc(runs.startedAt), asc(runs.id))
        .all()
        .map(toRun);
    },

    listFailedRevisionsInReview() {
      return db
        .select(RUN_COLUMNS)
        .from(runs)
        .innerJoin(workItems, eq(workItems.id, runs.workItemId))
        .where(
          and(
            eq(runs.result, "failed"),
            isNotNull(runs.originRunId),
            eq(workItems.status, "in_review"),
            isNull(workItems.deletedAt),
            isLatestRunOfItem(db),
          ),
        )
        .orderBy(desc(runs.startedAt), asc(runs.id))
        .all()
        .map(toRun);
    },

    listAnsweredRevisionsInReview() {
      return db
        .select({ ...RUN_COLUMNS, reason: workItemStatusChanges.reason })
        .from(runs)
        .innerJoin(workItems, eq(workItems.id, runs.workItemId))
        .innerJoin(
          workItemStatusChanges,
          eq(workItemStatusChanges.runId, runs.id),
        )
        .where(
          and(
            eq(runs.result, "succeeded"),
            isNotNull(runs.originRunId),
            eq(workItems.status, "in_review"),
            isNull(workItems.deletedAt),
            inArray(workItemStatusChanges.reason, [
              "request_answered",
              "request_declined",
            ]),
            isLatestRunOfItem(db),
          ),
        )
        .orderBy(desc(runs.startedAt), asc(runs.id))
        .all()
        .map(({ reason, ...row }): AnsweredRevision => ({
          run: toRun(row),
          // 問い合わせが、2つの理由の行だけに絞っている。
          reason:
            reason === "request_declined"
              ? "request_declined"
              : "request_answered",
        }));
    },

    closedPullRequestRunIds(workItemId) {
      // 実行と結んで、実行の ID を NULL のない列として読む。
      const rows = db
        .select({ id: runs.id })
        .from(runs)
        .innerJoin(
          workItemStatusChanges,
          eq(workItemStatusChanges.runId, runs.id),
        )
        .where(
          and(
            eq(runs.workItemId, workItemId),
            eq(workItemStatusChanges.reason, "pr_closed"),
          ),
        )
        .all();
      return new Set(rows.map((row) => row.id));
    },

    noCommitEndings(workItemId) {
      const rows = db
        .select({ id: runs.id, reason: workItemStatusChanges.reason })
        .from(runs)
        .innerJoin(
          workItemStatusChanges,
          eq(workItemStatusChanges.runId, runs.id),
        )
        .where(
          and(
            eq(runs.workItemId, workItemId),
            inArray(workItemStatusChanges.reason, [
              "request_answered",
              "request_declined",
            ]),
          ),
        )
        .all();
      return new Map(
        rows.map(({ id, reason }) => [
          id,
          // 問い合わせが、2つの理由の行だけに絞っている。
          reason === "request_declined"
            ? "request_declined"
            : "request_answered",
        ]),
      );
    },
  };
}
