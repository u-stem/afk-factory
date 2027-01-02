import { describe, expect, test } from "bun:test";

import type { AwayView } from "@/server/application/away-summary";
import { marksOf } from "@/server/application/change-request-marks.test-support";
import type { CurrentCiFailure } from "@/server/application/current-ci-repair";
import {
  createFindingFixProgress,
  type FindingFixProgress,
} from "@/server/application/finding-fix-progress";
import { createGetFactory } from "@/server/application/get-factory";
import { withoutFrame } from "@/server/application/loggable-error.test-support";
import {
  type PausedRunFixture,
  toPausedRuns,
} from "@/server/application/paused-run.test-support";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { FixRereviewState } from "@/server/application/ports/fix-rereview-store";
import type { PostMergeCheck } from "@/server/application/ports/post-merge-watch-store";
import type { HeldRequest } from "@/server/application/ports/reply-post-store";
import type { HandoffCandidate } from "@/server/application/ports/review-handoff-store";
import type {
  AnsweredRevision,
  InReviewRun,
  Run,
} from "@/server/application/ports/run-repository";
import type {
  ActiveScheduledCheck,
  ScheduledCheckAttempt,
} from "@/server/application/ports/scheduled-check-round-store";
import { createPullRequestWaits } from "@/server/application/pull-request-waits";
import { MAX_FIXES } from "@/server/application/run-work-item-verify";
import { createStartBlocks } from "@/server/application/start-blocks";
import type { StartIdleReason } from "@/server/application/start-state";
import type {
  ChangeRequest,
  ChangeRequestEntryKind,
} from "@/server/domain/change-request";
import type { CodexLoginState } from "@/server/domain/codex-login-state";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { FindingFixWait } from "@/server/domain/finding-fix-status";
import type { InputRequest } from "@/server/domain/input-request";
import type { InternalErrorSurge } from "@/server/domain/internal-error-surge";
import type { IssueChanges } from "@/server/domain/issue-change";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { StoredRepository } from "@/server/domain/repository-identity";
import type { HandoffOutcome } from "@/server/domain/review-handoff";
import { MAX_AUTO_RESUMES_AFTER_STOP } from "@/server/domain/run";
import { NO_STREAKS } from "@/server/domain/scheduled-check-round";
import type { UpdateView } from "@/server/domain/update-run";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-03T09:00:00.000Z");
const EXPIRES_AT = new Date("2027-01-03T09:00:00.000Z");
const LATER = new Date("2026-12-03T10:00:00.000Z");

const USAGE: RateLimitInfo = {
  status: "allowed",
  resetsAt: null,
  limitType: "five_hour",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [{ key: "five_hour", utilization: 0.4, resetsAt: NOW }],
};

// 利用の上限に達した知らせ。解除は1時間後。
const REJECTED_USAGE: RateLimitInfo = {
  status: "rejected",
  resetsAt: LATER,
  limitType: "five_hour",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [{ key: "five_hour", utilization: 1, resetsAt: LATER }],
};

const RUNNING: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-12",
  startedAt: NOW,
  startSha: null,
  phase: "preparing",
  fixCount: 0,
  result: "running",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: null,
  pausedAt: null,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: null,
  heldSha: null,
  heldAt: null,
  pushAllowedSha: null,
  pushAllowedAt: null,
  pushAllowedEntry: null,
  closeReason: null,
  closeEntry: null,
  humanCommitCount: null,
  originRunId: null,
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  report: null,
  reportUnreadable: false,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  autoReviewReasons: null,
  targetSha: null,
  conflictHeadSha: null,
  placeKind: null,
};

// 利用の上限で一時停止した実行。解除は1時間後。
const LIMITED: Run = {
  ...RUNNING,
  id: "run-p",
  workItemId: "item-p",
  result: "paused",
  pauseReason: "usage_limit",
  pausedAt: NOW,
  resumeAt: LATER,
};

function workItem(id: string): WorkItem {
  return {
    id,
    source: "ui",
    number: 12,
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "running",
    createdAt: NOW,
    updatedAt: NOW,
    position: 0,
    effectiveProductId: null,
  };
}

const WEB: StoredRepository = {
  id: "repository-web",
  productId: "product-a",
  fullName: "acme/web",
  githubId: null,
};
const API: StoredRepository = {
  id: "repository-api",
  productId: "product-a",
  fullName: "acme/api",
  githubId: null,
};

const LOGIN_TIMEOUT_MS = 5000;
const LOGIN_CACHE_MS = 30 * 1000;
const VERSION = {
  commit: "cb88c214e5d7a3b0f1c2d3e4f5a6b7c8d9e0f1a2",
  tag: "v0.2.0",
} as const;
const LOGIN_COMMAND = "CLAUDE_CONFIG_DIR=/data/login claude auth login";

type LoginAnswer = { loggedIn: boolean; expiresAt: Date | null } | undefined;

const LOGGED_IN: LoginAnswer = { loggedIn: true, expiresAt: EXPIRES_AT };
const LOGGED_OUT: LoginAnswer = { loggedIn: false, expiresAt: null };

type Options = {
  /** codex のログインの状態。省くと、していない。 */
  codexState?: CodexLoginState;
  running?: Run;
  usage?: RateLimitInfo | null;
  idleReason?: StartIdleReason | null;
  /** 開いた PR が人の確認を待っているタスクの数。確認待ちと、修正の実行が動いているタスク。 */
  inReview?: number;
  paused?: number;
  /** 最新の実行が失敗した修正の実行である、確認待ちのタスクの、その実行。 */
  failedRevisions?: readonly Run[];
  answeredRevisions?: readonly AnsweredRevision[];
  reportedRuns?: readonly Run[];
  /** 指摘の修正かその後の再レビューを待っているレビューの実行。鍵は実行の ID。 */
  findingFixWaits?: Readonly<Record<string, FindingFixWait>>;
  /** 指摘を渡すかの判断が、まだ書かれていない、レビューの実行の ID。 */
  undecidedHandoffs?: readonly string[];
  /** 指摘の修正の待ちの読み。渡すと、上の2つの代わりに使う。 */
  findingFixes?: Pick<
    FindingFixProgress,
    "waitOf" | "readWaitOf" | "handoffUndecided"
  >;
  /** 指摘がなく、GitHub への投稿が片づくのを待っている、レビューのタスクの ID。 */
  cleanReviewsAwaitingPost?: readonly string[];
  /** 確認待ちのタスクの、PR を作った実行。新しい順。 */
  inReviewRuns?: readonly InReviewRun[];
  /** 実行を始めた依頼。新しい順。 */
  started?: readonly ChangeRequest[];
  /** 人の答えを待っている入力待ちの止まりの数。 */
  awaitingInput?: number;
  /** 人が答えて、続きの実行を待っている止まりの数。 */
  inputQueued?: number;
  /** 人の答えを待っている、開いた止まり。 */
  stops?: readonly InputRequest[];
  /** 一時停止の実行。タスクも一時停止にある。 */
  pausedRuns?: readonly PausedRunFixture[];
  /** 返信を止めた依頼。 */
  heldReplies?: readonly HeldRequest[];
  /** PR を作った実行の ID ごとの、片づいていない CI の失敗。 */
  ciRepairs?: Readonly<Record<string, CurrentCiFailure>>;
  /** PR が衝突している印を持つタスクの ID。 */
  conflicting?: readonly string[];
  /** 衝突の自動の解消が、レビューを待っている印を持つ、PR を作った実行の ID。 */
  awaitingReview?: readonly string[];
  /** 並んでいる依頼。 */
  queued?: ChangeRequest;
  /** 並んでいる指摘だけの依頼の、ラベルの確かめの結果。省くと、付いている。 */
  findingLabel?: "present" | "gone";
  /** 自動進行が入っているか。省くと、設定の既定。 */
  autoRun?: boolean;
  /** リポジトリを使ってはいけない印を付けたタスクの ID。 */
  accessBlocked?: readonly string[];
  /** タスクがないか、消えているとき。 */
  noItem?: boolean;
  /** 実行の流れが動いているとき。 */
  active?: boolean;
  /** 動いている子のプロセスの数(実行の流れが持たない子も含む)。 */
  children?: number;
  /** 始めた仕事(見張りの回、判断、状態を変える要求)の数。 */
  work?: number;
  /** 新しい作業の開始を止めている期限(UTC のミリ秒)。省くと、止めていない。 */
  holdUntilMs?: number;
  /** 登録したリポジトリ。既定は acme/web だけ。 */
  registered?: readonly StoredRepository[];
  /** 直近に終わった実行。新しい順。 */
  finished?: readonly Run[];
  /** 設定のファイルの確かめの記憶に、まだ読んだ結果がないリポジトリ。省くと、すべて読んである。 */
  unreadConfigs?: readonly string[];
  /** 生きているプロダクトが結んだ拡張リポジトリ。 */
  extensions?: readonly string[];
  /** 拡張リポジトリのうち、まだ中身を読んでいないもの。 */
  unreadExtensions?: readonly string[];
  /** 拡張リポジトリの確かめを頼まれた時刻(ミリ秒)。 */
  extensionRequestedAt?: Readonly<Record<string, number>>;
  /** リポジトリの行の登録した時刻。鍵は行の ID。省いた行は、サーバーを起こした時刻より前に登録したものとする。 */
  registeredAt?: Readonly<Record<string, Date>>;
  /** 保存先が持つ、元の Issue の変化。鍵はタスクの ID。 */
  issueChanges?: Readonly<Record<string, IssueChanges & { since: Date }>>;
  /** 保存先が持つ、マージのコミットの CI を待つタスク。 */
  mergeChecks?: readonly PostMergeCheck[];
  /** タスクの状態。省いたタスクは、一時停止の実行があれば一時停止、なければ進行中。 */
  itemStatuses?: Readonly<Record<string, WorkItemStatus>>;
  /** 新しいリリースの見張りが答える状態。省くと、確認中。 */
  update?: UpdateView;
  away?: AwayView;
  hasLastAway?: boolean;
  scheduledChecks?: readonly ActiveScheduledCheck[];
  scheduledAttempts?: readonly ScheduledCheckAttempt[];
  /** 続いている内部エラーの急増。 */
  surge?: InternalErrorSurge;
  /** PR を作った実行ごとの、CI が終わった先頭のコミット。省いた実行は、CI が終わっていない。 */
  ciFinished?: Readonly<Record<string, string>>;
  /** CI の記録を最後に読んだ時刻。省けば `NOW`。 */
  ciReadAt?: Date;
  /** タスクごとの実行(新しい順)。省いたタスクは、`inReviewRuns` のそのタスクの実行だけを持つ。 */
  itemRuns?: Readonly<Record<string, readonly Run[]>>;
  /** 元のタスクごとの、PR 後のレビューのタスクの状態。省いたタスクは、レビューのタスクを持たない。 */
  reviewStatuses?: Readonly<Record<string, WorkItemStatus>>;
  /** 修正の後の再レビューの判断を待っている、レビューのタスクの ID。 */
  pendingRereviews?: readonly string[];
  /** 再レビューの判断の記録を読むと投げる例外。省くと、投げない。 */
  rereviewError?: Error;
  /** 「PR のレビュー」と「指摘の自動修正」の設定。省けば、既定の設定のままにする。 */
  reviewSettings?: Partial<FactorySettings>;
};

function setUp(options: Options = {}) {
  const loginTimeouts: (number | undefined)[] = [];
  // codex のログインを読んだ回数。
  const codexReads = { count: 0 };
  const logs: string[] = [];
  // 指摘の修正の待ちを読んだ、タスクの ID。
  const waitOfReads: string[] = [];
  // PR の待ちを読めなかったときの例外。
  const waitErrors: unknown[] = [];
  // 実行の並びを読んだ、タスクの ID。
  const itemRunReads: string[] = [];
  // 投稿の待ちの読みに渡した、レビューの実行の並び。
  const postPendingRuns: (readonly Run[])[] = [];
  // 次のログインの読み出しが返す答え。`hold` にすると、`release` を呼ぶまで返さない。`reject` にすると、答えずに投げる。
  const login: {
    answer: LoginAnswer;
    hold: boolean;
    reject: boolean;
    release: () => void;
  } = {
    answer: LOGGED_IN,
    hold: false,
    reject: false,
    release: () => undefined,
  };
  const clock = { now: NOW };
  const lookups: string[] = [];
  const reads = { rows: 0, readAll: false, lookups };
  const usage = options.usage === undefined ? USAGE : options.usage;
  const blocks = createStartBlocks();
  blocks.set("item-2", {
    reason: "missing_config",
    repository: "acme/web",
  });
  for (const workItemId of options.accessBlocked ?? []) {
    blocks.set(workItemId, { reason: "no_push", repository: "acme/web" });
  }
  const settings: Parameters<typeof createGetFactory>[0]["settings"] = {
    get: () => ({
      ...DEFAULT_FACTORY_SETTINGS,
      autoRun: options.autoRun ?? DEFAULT_FACTORY_SETTINGS.autoRun,
      ...options.reviewSettings,
    }),
  };
  const runs: Parameters<typeof createGetFactory>[0]["runs"] = {
    listRunning: () => (options.running === undefined ? [] : [options.running]),
    listPaused: () => toPausedRuns(options.pausedRuns ?? []),
    listFailedRevisionsInReview: () => options.failedRevisions ?? [],
    listAnsweredRevisionsInReview: () => options.answeredRevisions ?? [],
    listInReview: () => options.inReviewRuns ?? [],
    listReported: () => options.reportedRuns ?? [],
    listByWorkItem: (id) => {
      itemRunReads.push(id);
      // 確認待ちのタスクは、PR を作った実行を持つ。
      return (
        options.itemRuns?.[id] ??
        (options.inReviewRuns ?? []).filter((run) => run.workItemId === id)
      );
    },
  };
  const workItems: Parameters<typeof createGetFactory>[0]["workItems"] = {
    findById: (id) => {
      reads.lookups.push(id);
      return options.noItem === true
        ? undefined
        : {
            ...workItem(id),
            status:
              options.itemStatuses?.[id] ??
              (options.pausedRuns?.some((run) => run.workItemId === id)
                ? "paused"
                : "running"),
          };
    },
    lastStatusChange: () => undefined,
    countByStatus: (status) =>
      status === "paused" ? (options.paused ?? 0) : 0,
    countOpenPullRequests: () => options.inReview ?? 0,
  };
  const changeRequests: Parameters<
    typeof createGetFactory
  >[0]["changeRequests"] = {
    listMarksByPullRequest: (_workItemId, originRunId) =>
      marksOf(options.started ?? [], originRunId),
    findQueued: (workItemId) =>
      options.queued?.workItemId === workItemId ? options.queued : undefined,
    findByRunId: (runId) =>
      options.started?.find((request) => request.runId === runId),
  };
  const findingFixWaitOf: FindingFixProgress["waitOf"] = ({ id, runId }) => {
    waitOfReads.push(id);
    return runId === null ? null : (options.findingFixWaits?.[runId] ?? null);
  };
  const findingFixes = options.findingFixes ?? {
    waitOf: findingFixWaitOf,
    readWaitOf: findingFixWaitOf,
    handoffUndecided: (runId) =>
      options.undecidedHandoffs?.includes(runId) ?? false,
  };
  // 投稿を待つ PR は、タスクの ID で決める。止めているものは、挙げるかを変えないので、どれも止めない。
  const pullRequestWaits = createPullRequestWaits({
    ciRepair: (runId) => options.ciRepairs?.[runId],
    workItems,
    products: { findById: () => undefined },
    runs: {
      ...runs,
      listLatest: (ids) =>
        new Map(
          ids.flatMap((id) => {
            const run = options.itemRuns?.[id]?.[0];
            return run === undefined ? [] : [[id, run]];
          }),
        ),
    },
    pullRequests: { findByWorkItem: () => undefined },
    changeRequests,
    inputRequests: { findOpen: () => undefined },
    reviewLinks: {
      reviewItemsOf: (item) => {
        const status = options.reviewStatuses?.[item.id];
        return {
          items:
            status === undefined
              ? []
              : [
                  {
                    ...workItem(`review-of-${item.id}`),
                    number: 99,
                    kind: "review",
                    status,
                  },
                ],
          verified: true,
        };
      },
    },
    conflicts: { has: () => false, awaitsReview: () => false },
    fixRereviews: {
      listByWorkItem: (id) => {
        if (options.rereviewError !== undefined) throw options.rereviewError;
        return new Map<string, FixRereviewState>(
          options.pendingRereviews?.includes(id)
            ? [
                ["review-run-0", { kind: "decided", outcome: "started" }],
                ["review-run-1", { kind: "pending" }],
              ]
            : [["review-run-0", { kind: "decided", outcome: "started" }]],
        );
      },
    },
    settings,
    blocks,
    findingHolds: { labelOf: () => options.findingLabel ?? "present" },
    reviewHold: () => false,
    findingFixes,
    cleanReviews: {
      postPending: (workItemId, read) => {
        postPendingRuns.push(read);
        return options.cleanReviewsAwaitingPost?.includes(workItemId) === true;
      },
    },
    automatedIdle: () => undefined,
    factoryStops: () => [],
    overlapOf: () => undefined,
    clock: { now: () => clock.now },
    onError: (error) => waitErrors.push(error),
  });
  const getFactory = createGetFactory({
    codexLogin: {
      check: async () => {
        codexReads.count += 1;
        return options.codexState ?? "logged_out";
      },
      loginCommand: () => "codex login",
    },
    onFailure: () => {},
    ciRepair: (runId) => options.ciRepairs?.[runId],
    version: VERSION,
    updates: {
      view: async () => options.update ?? { kind: "checking" },
    },
    githubIntake: {
      view: () => ({
        issues: {
          enabled: false,
          reading: false,
          held: false,
          lastReadAt: null,
          failed: false,
          failures: [],
        },
        pullRequests: {
          enabled: false,
          reading: false,
          held: false,
          lastReadAt: null,
          failed: false,
          failures: [],
        },
      }),
    },
    away: {
      current: () => options.away ?? null,
      hasLast: () => options.hasLastAway ?? false,
    },
    settings,
    status: {
      login: async (timeoutMs) => {
        loginTimeouts.push(timeoutMs);
        if (login.reject) throw new Error("login read failed");
        const answer = login.answer;
        if (login.hold) {
          await new Promise<void>((resolve) => {
            login.release = resolve;
          });
        }
        return answer;
      },
      loginCommand: () => LOGIN_COMMAND,
      lastRateLimit: () =>
        usage === null ? null : { info: usage, recordedAt: NOW },
    },
    runs,
    changeRequests,
    posts: { listHeld: () => options.heldReplies ?? [] },
    conflicts: {
      has: (id) => options.conflicting?.includes(id) ?? false,
      awaitsReview: (id) => options.awaitingReview?.includes(id) ?? false,
    },
    findingHolds: { labelOf: () => options.findingLabel ?? "present" },
    ci: {
      finishedHead: (id, notReadBeforeMs) =>
        notReadBeforeMs !== undefined &&
        (options.ciReadAt ?? NOW).getTime() < notReadBeforeMs
          ? undefined
          : options.ciFinished?.[id],
    },
    pullRequestWaits,
    finishedRuns: { recent: () => options.finished ?? [] },
    workItems,
    inputRequests: {
      countUnanswered: () => options.awaitingInput ?? 0,
      countAnswered: () => options.inputQueued ?? 0,
      listUnanswered: () => options.stops ?? [],
      findByRunId: (runId) =>
        options.stops?.find((stop) => stop.runId === runId),
    },
    products: {
      listLiveExtensions: () =>
        (options.extensions ?? []).map((fullName) => ({
          fullName,
          githubId: `X_${fullName}`,
        })),
      listRepositoryRegistrations: () =>
        new Map(Object.entries(options.registeredAt ?? {})),
      listRegisteredRepositories: () => {
        reads.rows += 1;
        return options.registered ?? [WEB];
      },
    },
    configs: {
      last: (repository) =>
        !reads.readAll && options.unreadConfigs?.includes(repository) === true
          ? undefined
          : { sha: "a".repeat(40), read: { kind: "missing" } },
    },
    extensionChecks: {
      // 結んだ拡張リポジトリの ID は、`X_` に名前を続けたもの。
      last: (githubId) =>
        options.unreadExtensions?.includes(githubId.slice(2)) === true
          ? undefined
          : { kind: "unsynced", empty: false },
      requestedAt: (githubId) =>
        options.extensionRequestedAt?.[githubId.slice(2)],
    },
    control: { hasActive: () => options.active ?? false },
    findingFixes,
    cleanReviews: {
      awaitsPost: (workItemId) =>
        options.cleanReviewsAwaitingPost?.includes(workItemId) === true,
    },
    issues: {
      listChanges: () => new Map(Object.entries(options.issueChanges ?? {})),
    },
    postMerge: {
      listChecking: () => options.mergeChecks ?? [],
    },
    scheduledChecks: {
      listActive: () => options.scheduledChecks ?? [],
      listAttempts: () => options.scheduledAttempts ?? [],
    },
    surges: { open: () => options.surge ?? null },
    phones: { list: () => [] },
    blocks,
    state: { lastIdleReason: () => options.idleReason ?? null },
    hold: { untilMs: () => options.holdUntilMs ?? null },
    processes: { activeCount: () => options.children ?? 0 },
    work: { count: () => options.work ?? 0 },
    clock: { now: () => clock.now },
    loginTimeoutMs: LOGIN_TIMEOUT_MS,
    log: (message) => logs.push(withoutFrame(message)),
  });
  return {
    getFactory,
    loginTimeouts,
    codexReads,
    clock,
    login,
    reads,
    waitOfReads,
    waitErrors,
    itemRunReads,
    postPendingRuns,
    logs,
  };
}

/** 答えを返した後の、後片付け(答えの記録)まで進める。 */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const FAILED_CI: CurrentCiFailure = {
  id: "repair-1",
  workItemId: "item-1",
  originRunId: "run-0",
  headSha: "a".repeat(40),
  state: "detected",
  cause: null,
  reason: "auto_run_off",
  rerun: null,
  detectedAt: new Date("2026-12-02T00:00:00.000Z"),
  diagnosedAt: null,
  finishedAt: null,
  ciRunning: false,
};

describe("createGetFactory", () => {
  test("returns the state of the factory", async () => {
    const { getFactory } = setUp({
      running: RUNNING,
      idleReason: "busy",
      inReview: 2,
    });

    expect(await getFactory()).toEqual({
      settings: DEFAULT_FACTORY_SETTINGS,
      login: {
        loggedIn: true,
        expiresAt: EXPIRES_AT,
        command: LOGIN_COMMAND,
      },
      codexLogin: null,
      usage: USAGE,
      running: true,
      inFlight: true,
      holdUntilMs: null,
      idleReason: "busy",
      inReviewCount: 2,
      pausedCount: 0,
      awaitingInputCount: 0,
      gateReviewCount: 0,
      inputQueuedCount: 0,
      configsUnread: false,
      usageBlockingWindow: null,
      usageLimitEndsAtMs: null,
      fixLimit: MAX_FIXES,
      blocked: [{ workItemId: "item-2", reason: "missing_config" }],
      attention: [],
      version: VERSION,
      update: { kind: "checking" },
      githubIntake: {
        issues: {
          enabled: false,
          reading: false,
          held: false,
          lastReadAt: null,
          failed: false,
          failures: [],
        },
        pullRequests: {
          enabled: false,
          reading: false,
          held: false,
          lastReadAt: null,
          failed: false,
          failures: [],
        },
      },
      away: null,
      checkablePullRequests: [],
      hasLastAway: false,
      scheduledChecks: "none",
    });
  });

  test("returns the state of the release watch as it is", async () => {
    const update: UpdateView = {
      kind: "available",
      tag: "v0.22.0",
      blocker: "dirty",
    };
    const { getFactory } = setUp({ update });

    expect((await getFactory()).update).toEqual(update);
  });

  test("returns the version of the server it was given", async () => {
    const { getFactory } = setUp({});

    expect((await getFactory()).version).toBe(VERSION);
  });

  test("lists what needs a person from the idle reason", async () => {
    const { getFactory } = setUp({ idleReason: "gh_missing" });

    expect((await getFactory()).attention).toEqual([
      { key: "idle:gh_missing", kind: "start_blocked", reason: "gh_missing" },
    ]);
  });

  test("lists a full review backlog with the number of items in review", async () => {
    const { getFactory } = setUp({ idleReason: "review_backlog", inReview: 3 });

    expect((await getFactory()).attention).toEqual([
      {
        key: "idle:review_backlog",
        kind: "review_backlog",
        inReviewCount: 3,
        awaitingInputCount: 0,
        gateReviewCount: 0,
      },
    ]);
  });

  test("lists a full review backlog with the number of stops that wait for input", async () => {
    const { getFactory } = setUp({
      idleReason: "review_backlog",
      inReview: 2,
      awaitingInput: 1,
    });

    expect((await getFactory()).attention).toEqual([
      {
        key: "idle:review_backlog",
        kind: "review_backlog",
        inReviewCount: 2,
        awaitingInputCount: 1,
        gateReviewCount: 0,
      },
    ]);
  });

  test("lists a stop that waits for input, with its item", async () => {
    const { getFactory } = setUp({
      stops: [
        {
          id: "input-1",
          workItemId: "item-1",
          runId: "run-1",
          failureKind: "checks_failed",
          facts: null,
          factsUnreadable: true,
          brief: null,
          agentMessage: null,
          agentMessageTruncated: false,
          askedAt: NOW,
          note: null,
          answeredAt: null,
          answeredEntry: null,
          continuationRunId: null,
          closedAt: null,
        },
      ],
    });

    expect((await getFactory()).attention).toEqual([
      {
        key: "input:input-1",
        kind: "input_needed",
        workItemId: "item-1",
        title: "Title of item-1",
        workItemNumber: 12,
      },
    ]);
  });

  test("lists a paused run that waits for a decision", async () => {
    const run: Run = {
      ...LIMITED,
      id: "run-ci",
      pauseReason: "ci_files_changed",
      resumeAt: null,
    };
    const { getFactory } = setUp({ pausedRuns: [run] });

    expect((await getFactory()).attention).toEqual([
      {
        key: "paused:run-ci",
        kind: "decision_needed",
        reason: "ci_files_changed",
        workItemId: "item-p",
        title: "Title of item-p",
        workItemNumber: 12,
      },
    ]);
  });

  // ファクトリーが止まった一時停止で、自分で再開する回数を使い切った実行。
  const GAVE_UP: PausedRunFixture = {
    ...LIMITED,
    id: "run-lost",
    pauseReason: "factory_stopped",
    resumeAt: null,
    autoResumes: MAX_AUTO_RESUMES_AFTER_STOP,
  };

  test("lists a paused run that the factory gave up resuming", async () => {
    const { getFactory } = setUp({ pausedRuns: [GAVE_UP], autoRun: true });

    expect((await getFactory()).attention).toContainEqual({
      key: "paused:run-lost",
      kind: "decision_needed",
      reason: "factory_stopped",
      workItemId: "item-p",
      title: "Title of item-p",
      workItemNumber: 12,
    });
  });

  test("does not ask for a run of a blocked item that the factory gave up resuming", async () => {
    const { getFactory } = setUp({
      pausedRuns: [GAVE_UP],
      autoRun: true,
      accessBlocked: ["item-p"],
    });

    expect(
      (await getFactory()).attention.map((entry) => entry.kind),
    ).not.toContain("decision_needed");
  });

  test("lists a paused run that waits for the approval of a design", async () => {
    const run: Run = {
      ...LIMITED,
      id: "run-design",
      pauseReason: "design_review",
      resumeAt: null,
    };
    const { getFactory } = setUp({ pausedRuns: [run] });

    expect((await getFactory()).attention).toEqual([
      {
        key: "paused:run-design",
        kind: "decision_needed",
        reason: "design_review",
        workItemId: "item-p",
        title: "Title of item-p",
        workItemNumber: 12,
      },
    ]);
  });

  test("lists a full review backlog with the number of designs that wait for a check", async () => {
    const run: Run = {
      ...LIMITED,
      id: "run-design",
      pauseReason: "design_review",
      resumeAt: null,
    };
    const { getFactory } = setUp({
      idleReason: "review_backlog",
      pausedRuns: [run],
    });

    expect(
      (await getFactory()).attention.find(
        (entry) => entry.kind === "review_backlog",
      ),
    ).toMatchObject({ gateReviewCount: 1 });
  });

  test("lists a failure that repeats", async () => {
    const failed: Run = {
      ...RUNNING,
      result: "failed",
      failureKind: "checks_failed",
      finishedAt: NOW,
    };
    const { getFactory } = setUp({
      finished: [
        { ...failed, id: "run-new" },
        { ...failed, id: "run-old" },
      ],
    });

    expect((await getFactory()).attention).toEqual([
      {
        key: "failures:run-new",
        kind: "repeated_failure",
        failureKind: "checks_failed",
        stopped: false,
        workItemId: "item-1",
        title: "Title of item-1",
        workItemNumber: 12,
      },
    ]);
  });

  test("marks a failure that repeats as stopped when both runs stopped for input", async () => {
    const failed: Run = {
      ...RUNNING,
      result: "failed",
      failureKind: "no_commits",
      finishedAt: NOW,
    };
    const stopOf = (runId: string): InputRequest => ({
      id: `input-of-${runId}`,
      workItemId: "item-1",
      runId,
      failureKind: "no_commits",
      facts: null,
      factsUnreadable: true,
      brief: null,
      agentMessage: null,
      agentMessageTruncated: false,
      askedAt: NOW,
      note: null,
      answeredAt: NOW,
      answeredEntry: null,
      continuationRunId: null,
      closedAt: null,
    });
    const { getFactory } = setUp({
      finished: [
        { ...failed, id: "run-new" },
        { ...failed, id: "run-old" },
      ],
      stops: [stopOf("run-new"), stopOf("run-old")],
    });

    // `stops` は答えを待つ止まりとしても読まれるので、入力待ちの1件も並ぶ。
    expect(
      (await getFactory()).attention.filter(
        (entry) => entry.kind === "repeated_failure",
      ),
    ).toMatchObject([{ stopped: true }]);
  });

  test("lists a change request that could not be applied", async () => {
    const failed: Run = {
      ...RUNNING,
      id: "run-revision",
      result: "failed",
      failureKind: "branch_diverged",
      originRunId: "run-0",
    };
    const { getFactory } = setUp({ failedRevisions: [failed] });

    expect((await getFactory()).attention).toEqual([
      {
        key: "change_request:run-revision",
        kind: "change_request_failed",
        failureKind: "branch_diverged",
        workItemId: "item-1",
        title: "Title of item-1",
        workItemNumber: 12,
      },
    ]);
  });

  test("lists a change request that was answered without a commit", async () => {
    const answered: Run = {
      ...RUNNING,
      id: "run-revision",
      result: "succeeded",
      originRunId: "run-0",
    };
    const { getFactory } = setUp({
      answeredRevisions: [{ run: answered, reason: "request_declined" }],
    });

    expect((await getFactory()).attention).toEqual([
      {
        key: "change_request:run-revision",
        kind: "change_request_declined",
        workItemId: "item-1",
        title: "Title of item-1",
        workItemNumber: 12,
      },
    ]);
  });

  describe("a change request that was answered without a commit", () => {
    const answered: Run = {
      ...RUNNING,
      id: "run-revision",
      result: "succeeded",
      originRunId: "run-0",
    };
    const startedWith = (
      ...kinds: ChangeRequestEntryKind[]
    ): ChangeRequest => ({
      id: "request-s",
      workItemId: "item-1",
      originRunId: "run-0",
      entries: kinds.map((kind, index) => ({
        id: `entry-${index}`,
        kind,
        github: null,
        body: "Resolve.",
        reply: null,
      })),
      requestedAt: NOW,
      runId: "run-revision",
      withdrawnAt: null,
    });
    const kindsOf = (attention: readonly { readonly kind: string }[]) =>
      attention.map((entry) => entry.kind);

    test("lists nothing when every entry was queued by the factory, as in a conflict that was already gone", async () => {
      const { getFactory } = setUp({
        answeredRevisions: [{ run: answered, reason: "request_answered" }],
        started: [startedWith("auto_conflict")],
      });

      expect((await getFactory()).attention).toEqual([]);
    });

    // 落ちた CI の修正の結果は、CI の失敗の人の出番が知らせる。二重に知らせない。
    test.each(["request_answered", "request_declined"] as const)(
      "lists nothing when a run fixed only the failed CI (%s)",
      async (reason) => {
        const { getFactory } = setUp({
          answeredRevisions: [{ run: answered, reason }],
          started: [startedWith("auto_ci")],
        });

        expect((await getFactory()).attention).toEqual([]);
      },
    );

    test("lists nothing when a run that fixed only the failed CI failed", async () => {
      const failed: Run = {
        ...answered,
        result: "failed",
        failureKind: "branch_diverged",
      };
      const { getFactory } = setUp({
        failedRevisions: [failed],
        started: [startedWith("auto_ci")],
      });

      expect((await getFactory()).attention).toEqual([]);
    });

    test("still lists a failed run that a person also asked for", async () => {
      const failed: Run = {
        ...answered,
        result: "failed",
        failureKind: "branch_diverged",
      };
      const { getFactory } = setUp({
        failedRevisions: [failed],
        started: [startedWith("auto_ci", "screen")],
      });

      expect(kindsOf((await getFactory()).attention)).toEqual([
        "change_request_failed",
      ]);
    });

    test("lists nothing when every entry was a finding of a review", async () => {
      const { getFactory } = setUp({
        answeredRevisions: [{ run: answered, reason: "request_answered" }],
        started: [startedWith("review_finding", "review_finding")],
      });

      expect((await getFactory()).attention).toEqual([]);
    });

    test.each<[string, ChangeRequestEntryKind[]]>([
      ["a conflict that a human asked to resolve", ["conflict"]],
      [
        "an automatic request next to a typed entry",
        ["auto_conflict", "screen"],
      ],
      ["a fix of the failed CI next to a typed entry", ["auto_ci", "screen"]],
      ["a typed entry", ["screen"]],
    ])("still lists %s", async (_case, entryKinds) => {
      const { getFactory } = setUp({
        answeredRevisions: [{ run: answered, reason: "request_answered" }],
        started: [startedWith(...entryKinds)],
      });

      expect(kindsOf((await getFactory()).attention)).toEqual([
        "change_request_answered",
      ]);
    });

    test("still lists an answer whose request cannot be found", async () => {
      const { getFactory } = setUp({
        answeredRevisions: [{ run: answered, reason: "request_answered" }],
      });

      expect(kindsOf((await getFactory()).attention)).toEqual([
        "change_request_answered",
      ]);
    });

    test("still lists a request that the agent declined, even when the factory queued it", async () => {
      const { getFactory } = setUp({
        answeredRevisions: [{ run: answered, reason: "request_declined" }],
        started: [startedWith("auto_conflict")],
      });

      expect(kindsOf((await getFactory()).attention)).toEqual([
        "change_request_declined",
      ]);
    });
  });

  test("lists an investigation that waits for the person", async () => {
    const reported: Run = {
      ...RUNNING,
      id: "run-reported",
      result: "succeeded",
    };
    const { getFactory } = setUp({ reportedRuns: [reported] });

    expect((await getFactory()).attention).toEqual([
      {
        key: "investigation_reported:run-reported",
        kind: "investigation_reported",
        workItemId: "item-1",
        title: "Title of item-1",
        workItemNumber: 12,
      },
    ]);
  });

  test("leaves out a review that waits for the fix of its findings", async () => {
    const reported: Run = {
      ...RUNNING,
      id: "run-reported",
      result: "succeeded",
    };
    const { getFactory } = setUp({
      reportedRuns: [reported],
      findingFixWaits: { "run-reported": "fix_running" },
    });

    expect((await getFactory()).attention).toEqual([]);
  });

  test("leaves out a review whose hand-off is still pending", async () => {
    const reported: Run = {
      ...RUNNING,
      id: "run-reported",
      result: "succeeded",
    };
    const { getFactory } = setUp({
      reportedRuns: [reported],
      findingFixWaits: { "run-reported": "handoff_pending" },
    });

    expect((await getFactory()).attention).toEqual([]);
  });

  test("leaves out a review without findings that waits for its post", async () => {
    const reported: Run = {
      ...RUNNING,
      id: "run-reported",
      result: "succeeded",
    };
    const { getFactory } = setUp({
      reportedRuns: [reported],
      cleanReviewsAwaitingPost: ["item-1"],
    });

    expect((await getFactory()).attention).toEqual([]);
  });

  test("does not read the wait for the fix of a review that waits for its post", async () => {
    const reported: Run = {
      ...RUNNING,
      id: "run-reported",
      result: "succeeded",
    };
    const { getFactory, waitOfReads } = setUp({
      reportedRuns: [reported],
      cleanReviewsAwaitingPost: ["item-1"],
    });

    await getFactory();

    expect(waitOfReads).toEqual([]);
  });

  test("lists the other reported item next to a review that waits for its post", async () => {
    const waiting: Run = { ...RUNNING, id: "run-waiting", result: "succeeded" };
    const reported: Run = {
      ...RUNNING,
      id: "run-reported",
      workItemId: "item-2",
      result: "succeeded",
    };
    const { getFactory } = setUp({
      reportedRuns: [waiting, reported],
      cleanReviewsAwaitingPost: ["item-1"],
    });

    expect(
      (await getFactory()).attention.map((attention) => attention.key),
    ).toEqual(["investigation_reported:run-reported"]);
  });

  test("lists the other reported item next to a review that waits for the fix", async () => {
    const waiting: Run = { ...RUNNING, id: "run-waiting", result: "succeeded" };
    const reported: Run = {
      ...RUNNING,
      id: "run-reported",
      workItemId: "item-2",
      result: "succeeded",
    };
    const { getFactory } = setUp({
      reportedRuns: [waiting, reported],
      findingFixWaits: { "run-waiting": "rereview_pending" },
    });

    expect(
      (await getFactory()).attention.map((attention) => attention.key),
    ).toEqual(["investigation_reported:run-reported"]);
  });

  describe("a problem after the merge", () => {
    function check(overrides: Partial<PostMergeCheck>): PostMergeCheck {
      return {
        runId: "run-1",
        workItemId: "item-1",
        repository: "acme/web",
        prNumber: 7,
        mergeCommitSha: "e".repeat(40),
        mergedAt: NOW,
        ci: null,
        ...overrides,
      };
    }

    test("lists an item whose CI failed with its item", async () => {
      const { getFactory } = setUp({
        mergeChecks: [check({ ci: "failed" })],
      });

      expect((await getFactory()).attention).toEqual([
        {
          key: "post_merge:run-1:ci_failed",
          kind: "post_merge_problem",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 12,
          problem: "ci_failed",
        },
      ]);
    });

    test("lists an item whose CI has not finished three hours after the merge", async () => {
      const { getFactory } = setUp({
        mergeChecks: [
          check({
            mergedAt: new Date(NOW.getTime() - 3 * 60 * 60 * 1000),
          }),
        ],
      });

      expect((await getFactory()).attention).toMatchObject([
        { key: "post_merge:run-1:ci_pending", problem: "ci_pending" },
      ]);
    });

    test("lists nothing for an item that still waits for the CI", async () => {
      const { getFactory } = setUp({ mergeChecks: [check({})] });

      expect((await getFactory()).attention).toEqual([]);
    });
  });

  describe("a change of the Issue that the item came from", () => {
    const CHANGES: IssueChanges & { since: Date } = {
      bodyEditedAt: NOW,
      newComments: 2,
      latestCommentAt: LATER,
      since: new Date("2026-12-03T08:00:00.000Z"),
    };

    test("lists an unfinished item whose Issue changed", async () => {
      const { getFactory } = setUp({ issueChanges: { "item-1": CHANGES } });

      expect((await getFactory()).attention).toEqual([
        {
          key: "issue_changed:item-1:1796284800000",
          kind: "issue_changed",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 12,
          bodyEdited: true,
          newComments: 2,
        },
      ]);
    });

    test("changes the key once the starting point moved, as an acknowledge moves it", async () => {
      const { getFactory } = setUp({
        issueChanges: {
          "item-1": { ...CHANGES, since: new Date("2026-12-03T08:30:00.000Z") },
        },
      });

      expect((await getFactory()).attention.map((entry) => entry.key)).toEqual([
        "issue_changed:item-1:1796286600000",
      ]);
    });

    test("keeps the key when more changes arrive before an acknowledge", async () => {
      const { getFactory } = setUp({
        issueChanges: { "item-1": { ...CHANGES, newComments: 9 } },
      });

      expect((await getFactory()).attention.map((entry) => entry.key)).toEqual([
        "issue_changed:item-1:1796284800000",
      ]);
    });

    test("fetches the item of a pending change once for the status and the name", async () => {
      const { getFactory, reads } = setUp({
        issueChanges: { "item-1": CHANGES },
      });

      await getFactory();

      expect(reads.lookups.filter((id) => id === "item-1")).toHaveLength(1);
    });

    test("lists nothing when no change is recorded", async () => {
      const { getFactory } = setUp();

      expect((await getFactory()).attention).toEqual([]);
    });

    test.each(["done", "canceled"] as const)(
      "lists nothing for an item that is %s",
      async (status) => {
        const { getFactory } = setUp({
          issueChanges: { "item-1": CHANGES },
          itemStatuses: { "item-1": status },
        });

        expect((await getFactory()).attention).toEqual([]);
      },
    );

    test("lists nothing for an item that is gone", async () => {
      const { getFactory } = setUp({
        issueChanges: { "item-1": CHANGES },
        noItem: true,
      });

      expect((await getFactory()).attention).toEqual([]);
    });

    test("keeps the key the same from one round to the next", async () => {
      const { getFactory } = setUp({ issueChanges: { "item-1": CHANGES } });
      const first = (await getFactory()).attention.map((entry) => entry.key);

      expect((await getFactory()).attention.map((entry) => entry.key)).toEqual(
        first,
      );
    });

    test("lists the changes after the reported results", async () => {
      const reported: Run = {
        ...RUNNING,
        id: "run-reported",
        workItemId: "item-2",
        result: "succeeded",
      };
      const { getFactory } = setUp({
        reportedRuns: [reported],
        issueChanges: { "item-1": CHANGES },
      });

      expect((await getFactory()).attention.map((entry) => entry.kind)).toEqual(
        ["investigation_reported", "issue_changed"],
      );
    });

    test("does not change which reviews wait for the fix of their findings", async () => {
      const reported: Run = {
        ...RUNNING,
        id: "run-reported",
        result: "succeeded",
      };
      const { getFactory } = setUp({
        reportedRuns: [reported],
        findingFixWaits: { "run-reported": "fix_running" },
        issueChanges: { "item-2": CHANGES },
      });

      expect((await getFactory()).attention.map((entry) => entry.kind)).toEqual(
        ["issue_changed"],
      );
    });
  });

  describe("a pause of the receipt of GitHub comments", () => {
    const IN_REVIEW: InReviewRun = {
      ...RUNNING,
      id: "run-0",
      result: "succeeded",
      prNumber: 7,
      workItemKind: "feature",
    };

    function started(id: string, withText: boolean): ChangeRequest {
      return {
        id,
        workItemId: "item-1",
        originRunId: "run-0",
        entries: [
          withText
            ? {
                id: `entry-${id}`,
                kind: "screen",
                github: null,
                body: "Typed",
                reply: null,
              }
            : {
                id: `entry-${id}`,
                kind: "issue_comment",
                github: {
                  nodeId: `IC_${id}`,
                  databaseId: 1,
                  threadNodeId: null,
                  path: null,
                  line: null,
                  originalLine: null,
                  startLine: null,
                  diffHunk: null,
                  commitOid: null,
                  outdated: false,
                  inForeignThread: false,
                  commentedAt: NOW,
                },
                body: "From GitHub",
                reply: null,
              },
        ],
        requestedAt: NOW,
        runId: `run-${id}`,
        withdrawnAt: null,
      };
    }

    const AUTOMATED = [
      started("req-3", false),
      started("req-2", false),
      started("req-1", false),
    ];

    test("lists a pull request whose receipt stopped at the limit", async () => {
      const { getFactory } = setUp({
        inReviewRuns: [IN_REVIEW],
        started: AUTOMATED,
      });

      expect((await getFactory()).attention).toEqual([
        {
          key: "comment_intake:run-0",
          kind: "comment_intake_paused",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 12,
        },
      ]);
    });

    test("lists a request whose reply was held", async () => {
      const { getFactory } = setUp({
        heldReplies: [{ runId: "run-1", workItemId: "item-1" }],
      });

      expect((await getFactory()).attention).toEqual([
        {
          key: "reply_held:run-1",
          kind: "reply_held",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 12,
        },
      ]);
    });

    test("lists nothing below the limit", async () => {
      const { getFactory } = setUp({
        inReviewRuns: [IN_REVIEW],
        started: AUTOMATED.slice(1),
      });

      expect((await getFactory()).attention).toEqual([]);
    });

    test("lists nothing once a person asked in the latest request", async () => {
      const { getFactory } = setUp({
        inReviewRuns: [IN_REVIEW],
        started: [started("req-4", true), ...AUTOMATED],
      });

      expect((await getFactory()).attention).toEqual([]);
    });

    test("lists nothing for an item of the setup kind", async () => {
      const { getFactory } = setUp({
        inReviewRuns: [{ ...IN_REVIEW, workItemKind: "setup" }],
        started: AUTOMATED,
      });

      expect((await getFactory()).attention).toEqual([]);
    });
  });

  describe("a pull request that conflicts with the default branch", () => {
    const IN_REVIEW: InReviewRun = {
      ...RUNNING,
      id: "run-0",
      result: "succeeded",
      prNumber: 7,
      workItemKind: "feature",
    };

    test.each(["feature", "setup"] as const)(
      "lists a failed CI that only a person can move (%s)",
      async (workItemKind) => {
        const { getFactory } = setUp({
          inReviewRuns: [{ ...IN_REVIEW, workItemKind }, IN_REVIEW],
          ciRepairs: { "run-0": FAILED_CI },
        });

        expect((await getFactory()).attention).toEqual([
          {
            key: `pull_request_ci_failed:run-0:${FAILED_CI.headSha}:${FAILED_CI.detectedAt.getTime()}`,
            kind: "pull_request_ci_failed",
            workItemId: "item-1",
            title: "Title of item-1",
            workItemNumber: 12,
            cause: null,
            reason: "auto_run_off",
          },
        ]);
      },
    );

    test("lists nothing for a failed CI that the factory moves", async () => {
      const { getFactory } = setUp({
        inReviewRuns: [IN_REVIEW],
        ciRepairs: { "run-0": { ...FAILED_CI, reason: "review_pending" } },
      });

      expect((await getFactory()).attention).toEqual([]);
    });

    test.each([
      ["runs again", true, []],
      ["does not run", false, ["cause_undecided"]],
    ] as const)(
      "lists a failed CI given up unless the CI runs again: it %s",
      async (_case, ciRunning, reasons) => {
        const { getFactory } = setUp({
          inReviewRuns: [IN_REVIEW],
          ciRepairs: {
            "run-0": {
              ...FAILED_CI,
              state: "gave_up",
              cause: "undecided",
              reason: "cause_undecided",
              ciRunning,
            },
          },
        });

        expect(
          (await getFactory()).attention.map((entry) =>
            entry.kind === "pull_request_ci_failed" ? entry.reason : entry.kind,
          ),
        ).toEqual([...reasons]);
      },
    );

    test("lists an item in review whose pull request conflicts", async () => {
      const { getFactory } = setUp({
        inReviewRuns: [IN_REVIEW],
        conflicting: ["run-0"],
      });

      expect((await getFactory()).attention).toEqual([
        {
          key: "pull_request_conflicting:run-0",
          kind: "pull_request_conflicting",
          workItemId: "item-1",
          title: "Title of item-1",
          workItemNumber: 12,
        },
      ]);
    });

    test("lists nothing for an item whose pull request does not conflict", async () => {
      const { getFactory } = setUp({ inReviewRuns: [IN_REVIEW] });

      expect((await getFactory()).attention).toEqual([]);
    });

    test("lists nothing for a conflict mark of an item that left review", async () => {
      const { getFactory } = setUp({ conflicting: ["run-0"] });

      expect((await getFactory()).attention).toEqual([]);
    });

    test("lists an item of the setup kind", async () => {
      const { getFactory } = setUp({
        inReviewRuns: [{ ...IN_REVIEW, workItemKind: "setup" }],
        conflicting: ["run-0"],
      });

      expect(
        (await getFactory()).attention.map((attention) => attention.kind),
      ).toEqual(["pull_request_conflicting"]);
    });

    test("lists no conflict for a reported investigation, which waits in the same section", async () => {
      const reported: Run = {
        ...RUNNING,
        id: "run-reported",
        result: "succeeded",
      };
      const { getFactory } = setUp({
        reportedRuns: [reported],
        conflicting: ["run-reported"],
      });

      expect(
        (await getFactory()).attention.map((attention) => attention.kind),
      ).toEqual(["investigation_reported"]);
    });

    test("lists the conflict of a pull request next to a reported investigation", async () => {
      const reported: Run = {
        ...RUNNING,
        id: "run-reported",
        workItemId: "item-2",
        result: "succeeded",
      };
      const { getFactory } = setUp({
        inReviewRuns: [IN_REVIEW],
        reportedRuns: [reported],
        conflicting: ["run-0"],
      });

      expect(
        (await getFactory()).attention.map((attention) => attention.kind),
      ).toEqual(["pull_request_conflicting", "investigation_reported"]);
    });

    test("keys the entry by the latest run of the item and lists the item once", async () => {
      const { getFactory } = setUp({
        inReviewRuns: [
          { ...IN_REVIEW, id: "run-1" },
          { ...IN_REVIEW, id: "run-0" },
        ],
        conflicting: ["run-1"],
      });

      expect(
        (await getFactory()).attention.map((attention) => attention.key),
      ).toEqual(["pull_request_conflicting:run-1"]);
    });

    test("lists the conflict after a person withdrew the request that the factory queued, since nothing is queued and the factory will not queue it again", async () => {
      const { getFactory } = setUp({
        inReviewRuns: [IN_REVIEW],
        conflicting: ["run-0"],
        autoRun: true,
      });

      expect(
        (await getFactory()).attention.map((attention) => attention.kind),
      ).toEqual(["pull_request_conflicting"]);
    });

    test("lists the failure of the automatic resolution and the conflict together", async () => {
      const failed: Run = {
        ...RUNNING,
        id: "run-revision",
        result: "failed",
        failureKind: "conflict_unresolved",
        originRunId: "run-0",
      };
      const { getFactory } = setUp({
        inReviewRuns: [IN_REVIEW],
        conflicting: ["run-0"],
        failedRevisions: [failed],
        autoRun: true,
      });

      expect(
        (await getFactory()).attention.map((attention) => attention.kind),
      ).toEqual(["change_request_failed", "pull_request_conflicting"]);
    });

    test("lists the pause of the receipt and the conflict together once the limit of unattended runs is reached", async () => {
      const automatic = (id: string): ChangeRequest => ({
        id,
        workItemId: "item-1",
        originRunId: "run-0",
        entries: [
          {
            id: `entry-${id}`,
            kind: "auto_conflict",
            github: null,
            body: "Resolve.",
            reply: null,
          },
        ],
        requestedAt: NOW,
        runId: `run-${id}`,
        withdrawnAt: null,
      });
      const { getFactory } = setUp({
        inReviewRuns: [IN_REVIEW],
        conflicting: ["run-0"],
        started: [automatic("req-3"), automatic("req-2"), automatic("req-1")],
        autoRun: true,
      });

      expect(
        (await getFactory()).attention.map((attention) => attention.kind),
      ).toEqual(["comment_intake_paused", "pull_request_conflicting"]);
    });

    describe("while a request to resolve the conflict is queued", () => {
      const queuedWith = (
        ...kinds: ChangeRequestEntryKind[]
      ): ChangeRequest => ({
        id: "request-q",
        workItemId: "item-1",
        originRunId: "run-0",
        entries: kinds.map((kind, index) => ({
          id: `entry-${index}`,
          kind,
          github: null,
          body: "Resolve.",
          reply: null,
        })),
        requestedAt: NOW,
        runId: null,
        withdrawnAt: null,
      });
      const kinds = (attention: readonly { readonly kind: string }[]) =>
        attention.map((entry) => entry.kind);
      const CONFLICTING = {
        inReviewRuns: [IN_REVIEW],
        conflicting: ["run-0"],
      };

      test("lists nothing for an automatic request while auto run is on, because it will start", async () => {
        const { getFactory } = setUp({
          ...CONFLICTING,
          autoRun: true,
          queued: queuedWith("auto_conflict"),
        });

        expect((await getFactory()).attention).toEqual([]);
      });

      test.each([
        ["starts by itself", [], false],
        ["waits for the repository", ["item-1"], true],
      ] as const)(
        "lists a failed CI only when a person must move the request: it %s",
        async (_case, accessBlocked, listed) => {
          const { getFactory } = setUp({
            inReviewRuns: [IN_REVIEW],
            ciRepairs: { "run-0": FAILED_CI },
            queued: queuedWith("screen"),
            accessBlocked: [...accessBlocked],
          });

          expect(
            kinds((await getFactory()).attention).includes(
              "pull_request_ci_failed",
            ),
          ).toBe(listed);
        },
      );

      test("lists nothing for a request of a human while auto run is on", async () => {
        const { getFactory } = setUp({
          ...CONFLICTING,
          autoRun: true,
          queued: queuedWith("conflict"),
        });

        expect((await getFactory()).attention).toEqual([]);
      });

      test("lists nothing for a request of a human while auto run is off, because it starts anyway", async () => {
        const { getFactory } = setUp({
          ...CONFLICTING,
          autoRun: false,
          queued: queuedWith("conflict"),
        });

        expect((await getFactory()).attention).toEqual([]);
      });

      test("lists nothing for an automatic request that waits next to an entry that a human typed, while auto run is off", async () => {
        const { getFactory } = setUp({
          ...CONFLICTING,
          autoRun: false,
          queued: queuedWith("auto_conflict", "screen"),
        });

        expect((await getFactory()).attention).toEqual([]);
      });

      describe("an automatic request that cannot start although auto run is on", () => {
        // 週の枠が、新しく着手しない使用率を超えている。解除はまだ先。
        const OVER_THRESHOLD: RateLimitInfo = {
          status: "allowed_warning",
          resetsAt: null,
          limitType: "seven_day",
          observedAt: new Date("2026-12-03T09:00:00.000Z"),
          windows: [{ key: "seven_day", utilization: 0.99, resetsAt: LATER }],
        };

        test.each<[string, Partial<Parameters<typeof setUp>[0]>]>([
          ["the usage threshold is reached", { usage: OVER_THRESHOLD }],
          ["the usage limit holds", { usage: REJECTED_USAGE }],
          [
            "a run paused by the usage limit holds",
            { usage: null, pausedRuns: [LIMITED] },
          ],
          ["the repository cannot be used", { accessBlocked: ["item-1"] }],
        ])("lists the conflict while %s", async (_case, options) => {
          const { getFactory } = setUp({
            ...CONFLICTING,
            autoRun: true,
            queued: queuedWith("auto_conflict"),
            ...options,
          });

          expect(kinds((await getFactory()).attention)).toContain(
            "pull_request_conflicting",
          );
        });

        test("lists nothing once the usage allows", async () => {
          const { getFactory } = setUp({
            ...CONFLICTING,
            autoRun: true,
            queued: queuedWith("auto_conflict"),
            usage: USAGE,
          });

          expect((await getFactory()).attention).toEqual([]);
        });

        test("lists nothing for a request of a human above the usage threshold, because it starts anyway", async () => {
          const { getFactory } = setUp({
            ...CONFLICTING,
            autoRun: true,
            queued: queuedWith("auto_conflict", "conflict"),
            usage: OVER_THRESHOLD,
          });

          expect((await getFactory()).attention).toEqual([]);
        });
      });

      test.each<[string, Parameters<typeof queuedWith>]>([
        ["a conflict entry alone", ["conflict"]],
        ["a conflict entry and an entry typed", ["conflict", "screen"]],
      ])(
        "lists the conflict for a request of %s while the repository cannot be used, because it does not start",
        async (_case, kinds_) => {
          const { getFactory } = setUp({
            ...CONFLICTING,
            autoRun: true,
            queued: queuedWith(...kinds_),
            accessBlocked: ["item-1"],
          });

          expect(kinds((await getFactory()).attention)).toContain(
            "pull_request_conflicting",
          );
        },
      );

      test("lists the conflict for an automatic request that waits while auto run is off", async () => {
        const { getFactory } = setUp({
          ...CONFLICTING,
          autoRun: false,
          queued: queuedWith("auto_conflict"),
        });

        expect(kinds((await getFactory()).attention)).toEqual([
          "pull_request_conflicting",
        ]);
      });

      test("lists the conflict for a queued request that does not ask to resolve it", async () => {
        const { getFactory } = setUp({
          ...CONFLICTING,
          autoRun: true,
          queued: queuedWith("screen"),
        });

        expect(kinds((await getFactory()).attention)).toEqual([
          "pull_request_conflicting",
        ]);
      });

      describe("while the findings of a review are queued to be fixed", () => {
        const FIXING = {
          ...CONFLICTING,
          autoRun: true,
          queued: queuedWith("review_finding"),
          reviewSettings: { reviewFindingFix: true, pullRequestReview: true },
        };

        test("lists nothing, because the fix starts and the conflict is judged again after it", async () => {
          const { getFactory } = setUp(FIXING);

          expect((await getFactory()).attention).toEqual([]);
        });

        test("lists the conflict when the label is gone, because the fix does not start", async () => {
          const { getFactory } = setUp({ ...FIXING, findingLabel: "gone" });

          expect(kinds((await getFactory()).attention)).toContain(
            "pull_request_conflicting",
          );
        });
      });

      test("lists the conflict for a request of the pull request that was closed", async () => {
        const { getFactory } = setUp({
          ...CONFLICTING,
          autoRun: true,
          queued: { ...queuedWith("auto_conflict"), originRunId: "run-old" },
        });

        expect(kinds((await getFactory()).attention)).toEqual([
          "pull_request_conflicting",
        ]);
      });

      test("lists the conflict when no request is queued, as after a request that started and failed", async () => {
        const { getFactory } = setUp({
          ...CONFLICTING,
          autoRun: true,
        });

        expect(kinds((await getFactory()).attention)).toEqual([
          "pull_request_conflicting",
        ]);
      });
    });

    describe("while the automatic resolution waits for the review", () => {
      const WAITING = {
        inReviewRuns: [IN_REVIEW],
        conflicting: ["run-0"],
        awaitingReview: ["run-0"],
      };

      test("lists nothing while auto run is on, because the resolution will start", async () => {
        const { getFactory } = setUp({ ...WAITING, autoRun: true });

        expect((await getFactory()).attention).toEqual([]);
      });

      test("lists the conflict once auto run is switched off", async () => {
        const { getFactory } = setUp({ ...WAITING, autoRun: false });

        expect(
          (await getFactory()).attention.map((attention) => attention.kind),
        ).toEqual(["pull_request_conflicting"]);
      });
    });

    test("lists nothing for the mark of a pull request that was closed and made again", async () => {
      const { getFactory } = setUp({
        inReviewRuns: [
          { ...IN_REVIEW, id: "run-1" },
          { ...IN_REVIEW, id: "run-0" },
        ],
        conflicting: ["run-0"],
      });

      expect((await getFactory()).attention).toEqual([]);
    });
  });

  test("reads the registered rows once", async () => {
    const { getFactory, reads } = setUp({ registered: [WEB, API] });

    await getFactory();

    expect(reads.rows).toBe(1);
  });

  describe("configsUnread for the extension repositories", () => {
    const UNREAD = {
      extensions: ["acme/kit"],
      unreadExtensions: ["acme/kit"],
    };

    test("is true while the contents of a linked extension repository have not been read", async () => {
      const { getFactory } = setUp(UNREAD);

      expect((await getFactory()).configsUnread).toBe(true);
    });

    test("is false once they have been read", async () => {
      const { getFactory } = setUp({ extensions: ["acme/kit"] });

      expect((await getFactory()).configsUnread).toBe(false);
    });

    test("stops after a while from the start of the server", async () => {
      const { getFactory, clock } = setUp(UNREAD);
      clock.now = new Date(NOW.getTime() + 60_000);

      expect((await getFactory()).configsUnread).toBe(false);
    });

    test("counts from the time the check was asked for", async () => {
      const { getFactory, clock } = setUp({
        ...UNREAD,
        extensionRequestedAt: {
          "acme/kit": NOW.getTime() + 30_000,
        },
      });
      clock.now = new Date(NOW.getTime() + 89_999);

      expect((await getFactory()).configsUnread).toBe(true);
    });

    test("stops a while after the check was asked for", async () => {
      const { getFactory, clock } = setUp({
        ...UNREAD,
        extensionRequestedAt: { "acme/kit": NOW.getTime() + 30_000 },
      });
      clock.now = new Date(NOW.getTime() + 90_000);

      expect((await getFactory()).configsUnread).toBe(false);
    });
  });

  describe("configsUnread", () => {
    const UNREAD = { registered: [WEB, API], unreadConfigs: [API.fullName] };

    test("is false when every registered config file has been read", async () => {
      const { getFactory } = setUp({ registered: [WEB, API] });

      expect((await getFactory()).configsUnread).toBe(false);
    });

    test("is true while a registered config file has not been read", async () => {
      const { getFactory } = setUp(UNREAD);

      expect((await getFactory()).configsUnread).toBe(true);
    });

    test("is false again once the read has been done", async () => {
      const { getFactory, reads } = setUp(UNREAD);
      reads.readAll = true;

      expect((await getFactory()).configsUnread).toBe(false);
    });

    test("stops after a while when the read cannot happen", async () => {
      const { getFactory, clock } = setUp(UNREAD);
      clock.now = new Date(NOW.getTime() + 60_000);

      expect((await getFactory()).configsUnread).toBe(false);
    });

    test("keeps waiting until the time has passed since the server started", async () => {
      const { getFactory, clock } = setUp(UNREAD);
      clock.now = new Date(NOW.getTime() + 59_999);

      expect((await getFactory()).configsUnread).toBe(true);
    });

    test("counts from the registration when the repository was registered after the start", async () => {
      const { getFactory, clock } = setUp({
        ...UNREAD,
        registeredAt: { [API.id]: new Date(NOW.getTime() + 30_000) },
      });
      clock.now = new Date(NOW.getTime() + 89_999);

      expect((await getFactory()).configsUnread).toBe(true);
    });

    test("stops a while after the registration too", async () => {
      const { getFactory, clock } = setUp({
        ...UNREAD,
        registeredAt: { [API.id]: new Date(NOW.getTime() + 30_000) },
      });
      clock.now = new Date(NOW.getTime() + 90_000);

      expect((await getFactory()).configsUnread).toBe(false);
    });

    test("counts from the start when the repository was registered before it", async () => {
      const { getFactory, clock } = setUp({
        ...UNREAD,
        registeredAt: { [API.id]: new Date(NOW.getTime() - 3_600_000) },
      });
      clock.now = new Date(NOW.getTime() + 60_000);

      expect((await getFactory()).configsUnread).toBe(false);
    });

    test("keeps no state between reads", async () => {
      const { getFactory, clock } = setUp(UNREAD);
      clock.now = new Date(NOW.getTime() + 59_999);
      await getFactory();
      clock.now = new Date(NOW.getTime() + 60_000);

      expect((await getFactory()).configsUnread).toBe(false);
    });
  });

  test("counts the stops that wait for an answer", async () => {
    const { getFactory } = setUp({ awaitingInput: 2 });

    expect((await getFactory()).awaitingInputCount).toBe(2);
  });

  test("counts the designs that wait for the approval of a person", async () => {
    const run: Run = {
      ...LIMITED,
      id: "run-design",
      pauseReason: "design_review",
      resumeAt: null,
    };
    const { getFactory } = setUp({ pausedRuns: [run] });

    expect((await getFactory()).gateReviewCount).toBe(1);
  });

  test("counts the stops that a person answered and that wait for a slot", async () => {
    const { getFactory } = setUp({ inputQueued: 1 });

    expect((await getFactory()).inputQueuedCount).toBe(1);
  });

  test("returns no away while nobody is away", async () => {
    const { getFactory } = setUp({});

    expect((await getFactory()).away).toBeNull();
  });

  test("returns the away that continues", async () => {
    const away: AwayView = {
      id: "away-1",
      startedAt: LATER,
      turnsOffAutoRun: true,
      counts: { turns: 2, progress: 3 },
    };
    const { getFactory } = setUp({ away });

    expect((await getFactory()).away).toEqual(away);
  });

  test("tells whether an away has ended before", async () => {
    const { getFactory } = setUp({ hasLastAway: true });

    expect((await getFactory()).hasLastAway).toBe(true);
  });

  const ACTIVE_CHECK: ActiveScheduledCheck = {
    id: "check-1",
    productId: "product-1",
    repositoryId: "repository-1",
    repository: "acme/web",
    name: "audit",
    approvedCommand: "bun audit",
    schedule: { cadence: "daily", minuteOfDay: 540 },
    passGhLogin: false,
    nextDueAt: null,
    requestedAt: null,
    retryAt: null,
    attemptId: null,
    streaks: NO_STREAKS,
    block: null,
  };
  const ATTEMPT: ScheduledCheckAttempt = {
    id: "attempt-1",
    repository: "acme/web",
    running: true,
    streaks: NO_STREAKS,
  };

  test.each<[string, Parameters<typeof setUp>[0], string]>([
    ["no check is on", {}, "none"],
    [
      "a check waits for its time",
      { scheduledChecks: [ACTIVE_CHECK] },
      "waiting",
    ],
    [
      "only the folder of a check is left",
      {
        scheduledChecks: [ACTIVE_CHECK],
        scheduledAttempts: [{ ...ATTEMPT, running: false }],
      },
      "waiting",
    ],
    ["a check runs", { scheduledAttempts: [ATTEMPT] }, "running"],
    [
      "the user asked for a run",
      {
        scheduledChecks: [
          {
            ...ACTIVE_CHECK,
            requestedAt: new Date("2026-12-02T00:00:00.000Z"),
          },
        ],
      },
      "running",
    ],
  ])("tells the state of the scheduled checks when %s", async (...given) => {
    const [, options, expected] = given;
    const factory = await setUp(options).getFactory();

    expect<string>(factory.scheduledChecks).toBe(expected);
  });

  test("asks for a person when a scheduled check cannot run", async () => {
    const { getFactory } = setUp({
      scheduledChecks: [
        ACTIVE_CHECK,
        {
          ...ACTIVE_CHECK,
          id: "check-2",
          block: {
            reason: "command_changed",
            since: new Date("2026-12-02T00:00:00.000Z"),
          },
        },
      ],
    });

    expect((await getFactory()).attention).toMatchObject([
      { kind: "scheduled_check_stopped", reason: "command_changed" },
    ]);
  });

  test("counts the paused items", async () => {
    const { getFactory } = setUp({ paused: 2 });

    expect((await getFactory()).pausedCount).toBe(2);
  });

  test.each([
    ["a rejected report", REJECTED_USAGE, LATER.getTime()],
    ["no limit", null, null],
  ] as const)(
    "returns the end of the usage limit (%s)",
    async (_case, usage, expected) => {
      const { getFactory } = setUp({ usage });

      expect((await getFactory()).usageLimitEndsAtMs).toBe(expected);
    },
  );

  test("returns the end of a usage-limit pause without a report", async () => {
    const { getFactory } = setUp({ usage: null, pausedRuns: [LIMITED] });

    expect((await getFactory()).usageLimitEndsAtMs).toBe(LATER.getTime());
  });

  test.each([
    ["GPT is chosen", "gpt-6-luna", LATER.getTime()],
    ["only Claude is used", null, null],
  ] as const)(
    "returns the end of the limit of codex only while %s",
    async (_case, reviewModel, expected) => {
      const { getFactory } = setUp({
        usage: null,
        reviewSettings: { agentModel: "opus", reviewModel },
        pausedRuns: [{ ...LIMITED, lastRequestedModel: "gpt-6-luna" }],
      });

      expect((await getFactory()).usageLimitEndsAtMs).toBe(expected);
    },
  );

  test("tells nothing is running without a running run", async () => {
    const { getFactory } = setUp();

    expect((await getFactory()).running).toBe(false);
  });

  test("tells it is running while a flow is active without a running run", async () => {
    const { getFactory } = setUp({ active: true });

    expect((await getFactory()).running).toBe(true);
  });

  test("tells nothing is running when the item is gone", async () => {
    const { getFactory } = setUp({ running: RUNNING, noItem: true });

    expect((await getFactory()).running).toBe(false);
  });

  test.each([
    ["nothing lives", {}, false],
    ["a run is running", { running: RUNNING }, true],
    ["a flow is active without a running run", { active: true }, true],
    ["a child process lives", { children: 1 }, true],
    ["several child processes live", { children: 3 }, true],
    ["a piece of work is in flight without a child process", { work: 1 }, true],
  ] as const)(
    "tells whether anything is in flight when %s",
    async (_case, options, inFlight) => {
      const { getFactory } = setUp(options);

      expect((await getFactory()).inFlight).toBe(inFlight);
    },
  );

  test("tells a live child process is in flight but not running", async () => {
    const { getFactory } = setUp({ children: 1 });

    expect((await getFactory()).running).toBe(false);
  });

  test("tells nothing is in flight when the item of the running run is gone", async () => {
    const { getFactory } = setUp({ running: RUNNING, noItem: true });

    expect((await getFactory()).inFlight).toBe(false);
  });

  test("returns the end of the hold on new work", async () => {
    const { getFactory } = setUp({ holdUntilMs: LATER.getTime() });

    expect((await getFactory()).holdUntilMs).toBe(LATER.getTime());
  });

  test("returns no end of a hold when new work is not held", async () => {
    const { getFactory } = setUp();

    expect((await getFactory()).holdUntilMs).toBeNull();
  });

  describe("what begins while the login is read", () => {
    // 初めてのログインの読み出しを止めておき、その間に `begin` で状態を変えてから、読み出しを終えて答えを待つ。
    async function factoryAfter(begin: (options: Options) => void) {
      const options: Options = {};
      const { getFactory, login } = setUp(options);
      login.hold = true;
      const pending = getFactory();
      await settle();
      begin(options);
      login.release();
      return pending;
    }

    test("tells a run that began during the read as running", async () => {
      const factory = await factoryAfter((options) => {
        options.active = true;
      });

      expect(factory.running).toBe(true);
    });

    test("tells a child process that began during the read as in flight", async () => {
      const factory = await factoryAfter((options) => {
        options.children = 1;
      });

      expect(factory.inFlight).toBe(true);
    });

    test("tells a piece of work that began during the read as in flight", async () => {
      const factory = await factoryAfter((options) => {
        options.work = 1;
      });

      expect(factory.inFlight).toBe(true);
    });

    test("returns a hold that began during the read", async () => {
      const factory = await factoryAfter((options) => {
        options.holdUntilMs = LATER.getTime();
      });

      expect(factory.holdUntilMs).toBe(LATER.getTime());
    });
  });

  test("returns no usage before a rate limit is recorded", async () => {
    const { getFactory } = setUp({ usage: null });

    expect((await getFactory()).usage).toBeNull();
  });

  test("returns no blocking window before a rate limit is recorded", async () => {
    const { getFactory } = setUp({
      usage: null,
      idleReason: "usage_threshold",
    });

    expect((await getFactory()).usageBlockingWindow).toBeNull();
  });

  test("returns the window that holds back the start, the one that resets last", async () => {
    const weekly = {
      key: "seven_day",
      utilization: 0.95,
      resetsAt: new Date("2026-12-08T09:00:00.000Z"),
    };
    const { getFactory } = setUp({
      idleReason: "usage_threshold",
      usage: {
        ...REJECTED_USAGE,
        windows: [...REJECTED_USAGE.windows, weekly],
      },
    });

    expect((await getFactory()).usageBlockingWindow).toEqual(weekly);
  });

  test.each<[string, StartIdleReason | null]>([
    ["another idle reason", "busy"],
    ["no idle reason, as when human requested work started", null],
  ])("returns no blocking window with %s", async (_case, idleReason) => {
    const { getFactory } = setUp({
      idleReason,
      usage: { ...REJECTED_USAGE, status: "allowed_warning" },
    });

    expect((await getFactory()).usageBlockingWindow).toBeNull();
  });

  test("returns no blocking window below the thresholds", async () => {
    const { getFactory } = setUp({
      idleReason: "usage_threshold",
      usage: {
        ...USAGE,
        windows: [{ key: "five_hour", utilization: 0.1, resetsAt: LATER }],
      },
    });

    expect((await getFactory()).usageBlockingWindow).toBeNull();
  });

  test("returns no idle reason when the last check started", async () => {
    const { getFactory } = setUp({ idleReason: null });

    expect((await getFactory()).idleReason).toBeNull();
  });

  describe("of codex", () => {
    const WITH_CODEX = {
      reviewSettings: { agentModel: "opus", reviewModel: "gpt-6-luna" },
    } as const;

    test.each(["logged_in", "logged_out", "missing", "unread"] as const)(
      "tells the login while one of its models is chosen (%s)",
      async (codexState) => {
        const { getFactory } = setUp({ ...WITH_CODEX, codexState });

        expect((await getFactory()).codexLogin).toEqual({
          state: codexState,
          command: "codex login",
        });
      },
    );

    // 続けて待つと、サーバーが10秒で応答を切る。
    test("does not wait for claude before it reads the login", async () => {
      const { getFactory, login, codexReads } = setUp(WITH_CODEX);
      login.hold = true;

      void getFactory();
      await settle();

      expect(codexReads.count).toBe(1);
    });

    test("does not read the login while only models of claude are chosen", async () => {
      const { getFactory, codexReads } = setUp();

      await getFactory();

      expect(codexReads.count).toBe(0);
    });

    test("tells that the user logged in on the first read after the cache time", async () => {
      const world: { codexState: CodexLoginState } & typeof WITH_CODEX = {
        ...WITH_CODEX,
        codexState: "logged_out",
      };
      const { getFactory, clock } = setUp(world);
      await getFactory();
      world.codexState = "logged_in";
      clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);

      const factory = await getFactory();

      expect(factory.codexLogin?.state).toBe("logged_in");
    });

    // 着手は、読めない間も止まる。「ログインしています」のままだと、止まった理由がどこにも出ない。
    test.each(["logged_out", "missing", "unread"] as const)(
      "tells %s on the second read after the cache time, even after a login",
      async (codexState) => {
        const world: { codexState: CodexLoginState } & typeof WITH_CODEX = {
          ...WITH_CODEX,
          codexState: "logged_in",
        };
        const { getFactory, clock } = setUp(world);
        await getFactory();
        world.codexState = codexState;
        clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
        // 1回目は、待たずに前の答えを返し、読み直しを始める。
        await getFactory();
        await settle();

        const factory = await getFactory();

        expect(factory.codexLogin?.state).toBe(codexState);
      },
    );
  });

  test("reads the login within the time limit for the answer", async () => {
    const { getFactory, loginTimeouts } = setUp();

    await getFactory();

    expect(loginTimeouts).toEqual([LOGIN_TIMEOUT_MS]);
  });

  test("reuses the login answer within the cache time", async () => {
    const { getFactory, loginTimeouts, clock } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS - 1);

    await getFactory();

    expect(loginTimeouts).toHaveLength(1);
  });

  test("reads the login again once the cache time has passed", async () => {
    const { getFactory, loginTimeouts, clock } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);

    await getFactory();

    expect(loginTimeouts).toHaveLength(2);
  });

  test("reads the login once for calls that overlap", async () => {
    const { getFactory, loginTimeouts } = setUp();

    await Promise.all([getFactory(), getFactory()]);

    expect(loginTimeouts).toHaveLength(1);
  });

  test("answers with the last login while it reads the login again", async () => {
    const { getFactory, clock, login } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.answer = LOGGED_OUT;
    login.hold = true;

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(true);
  });

  test("answers with the new login once the read again finishes", async () => {
    const { getFactory, clock, login } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.answer = LOGGED_OUT;
    await getFactory();
    await settle();

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(false);
  });

  test("keeps the last login when a read again cannot read it", async () => {
    const { getFactory, clock, login } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.answer = undefined;
    await getFactory();
    await settle();

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(true);
  });

  test("keeps the last login when a read again rejects", async () => {
    const { getFactory, clock, login } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.reject = true;
    await getFactory();
    await settle();

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(true);
  });

  test("reads the login again after a read rejects", async () => {
    const { getFactory, clock, login, loginTimeouts } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.reject = true;
    await getFactory();
    await settle();
    login.reject = false;
    clock.now = new Date(NOW.getTime() + 2 * LOGIN_CACHE_MS);

    await getFactory();

    expect(loginTimeouts).toHaveLength(3);
  });

  const LOGIN_LINE = "Failed to read the Claude Code login (Error)";

  test("writes the name of the error once while the login read keeps rejecting", async () => {
    const { getFactory, clock, login, logs } = setUp();
    login.reject = true;
    await getFactory();
    await settle();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);

    await getFactory();
    await settle();

    expect(logs).toEqual([LOGIN_LINE]);
  });

  test("writes the line again when the login read starts to reject again", async () => {
    const { getFactory, clock, login, logs } = setUp();
    for (const [index, reject] of [true, false, true].entries()) {
      clock.now = new Date(NOW.getTime() + index * LOGIN_CACHE_MS);
      login.reject = reject;
      await getFactory();
      await settle();
    }

    expect(logs).toEqual([LOGIN_LINE, LOGIN_LINE]);
  });

  test("answers logged out when the first read rejects", async () => {
    const { getFactory, login } = setUp();
    login.reject = true;

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(false);
  });

  test("answers logged out when the first read cannot read the login", async () => {
    const { getFactory, login } = setUp();
    login.answer = undefined;

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(false);
  });

  test("waits for the read again when no login has been read yet", async () => {
    const { getFactory, clock, login } = setUp();
    login.answer = undefined;
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.answer = LOGGED_IN;

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(true);
  });
});

describe("the pull requests that a person can check", () => {
  const HEAD = "f".repeat(40);
  const IN_REVIEW: InReviewRun = {
    ...RUNNING,
    id: "run-0",
    result: "succeeded",
    prNumber: 7,
    prUrl: "https://github.com/acme/web/pull/7",
    workItemKind: "feature",
  };
  const QUEUED: ChangeRequest = {
    id: "req-1",
    workItemId: "item-1",
    originRunId: "run-0",
    entries: [
      {
        id: "entry-1",
        kind: "screen",
        github: null,
        body: "Typed",
        reply: null,
      },
    ],
    requestedAt: NOW,
    runId: null,
    withdrawnAt: null,
  };

  // 確認待ちのタスクで、CI が終わった PR。ほかの決まりは、上書きで変える。
  function checkable(options: Options = {}) {
    return setUp({
      inReviewRuns: [IN_REVIEW],
      itemStatuses: { "item-1": "in_review" },
      ciFinished: { "run-0": HEAD },
      reviewSettings: { pullRequestReview: true, reviewFindingFix: true },
      ...options,
    });
  }

  test("lists a pull request whose CI finished and whose review is done", async () => {
    const { getFactory } = checkable({
      reviewStatuses: { "item-1": "done" },
    });

    expect((await getFactory()).checkablePullRequests).toEqual([
      {
        key: `checkable:run-0:${HEAD}`,
        workItemId: "item-1",
        workItemNumber: 12,
        title: "Title of item-1",
        prNumber: 7,
        repository: "acme/web",
        prUrl: "https://github.com/acme/web/pull/7",
      },
    ]);
  });

  test("lists a pull request that has no review", async () => {
    const { getFactory } = checkable();

    expect(
      (await getFactory()).checkablePullRequests.map((entry) => entry.key),
    ).toEqual([`checkable:run-0:${HEAD}`]);
  });

  test("leaves out a pull request whose CI has not finished", async () => {
    const { getFactory } = checkable({ ciFinished: {} });

    expect((await getFactory()).checkablePullRequests).toEqual([]);
  });

  test.each<WorkItemStatus>(["todo", "running", "paused", "awaiting_input"])(
    "leaves out a pull request whose review is %s",
    async (status) => {
      const { getFactory } = checkable({
        reviewStatuses: { "item-1": status },
      });

      expect((await getFactory()).checkablePullRequests).toEqual([]);
    },
  );

  test.each<WorkItemStatus>(["in_review", "reported", "on_hold", "failed"])(
    "lists a pull request whose review is %s",
    async (status) => {
      const { getFactory } = checkable({
        reviewStatuses: { "item-1": status },
      });

      expect((await getFactory()).checkablePullRequests).toHaveLength(1);
    },
  );

  // 修正が push した後、再レビューを始めるかを決める前は、レビューのタスクが確認待ちのまま残る。
  test.each<WorkItemStatus>(["in_review", "reported"])(
    "leaves out a pull request whose %s review awaits a re-review after a fix",
    async (status) => {
      const { getFactory } = checkable({
        reviewStatuses: { "item-1": status },
        pendingRereviews: ["review-of-item-1"],
      });

      expect((await getFactory()).checkablePullRequests).toEqual([]);
    },
  );

  // 正しくない行はひとりでに直らないので、待つとすると、PR がいつまでも挙がらない。
  test("lists a pull request whose re-review record cannot be read", async () => {
    const rereviewError = new Error("Invalid fix re-review row");
    const { getFactory, waitErrors } = checkable({
      reviewStatuses: { "item-1": "reported" },
      rereviewError,
    });

    expect((await getFactory()).checkablePullRequests).toHaveLength(1);
    expect(waitErrors).toEqual([rereviewError]);
  });

  // 保留と失敗の間は、再レビューの判断が書かれないので、判断を待たない。
  test.each<WorkItemStatus>(["on_hold", "failed"])(
    "lists a pull request whose %s review awaits a re-review after a fix",
    async (status) => {
      const { getFactory } = checkable({
        reviewStatuses: { "item-1": status },
        pendingRereviews: ["review-of-item-1"],
      });

      expect((await getFactory()).checkablePullRequests).toHaveLength(1);
    },
  );

  // 指摘を持って終えたレビューは、渡すかの判断が書かれるまで、修正が並ぶかもしれない。
  const REVIEW_RUN: Run = {
    ...RUNNING,
    id: "review-run-1",
    workItemId: "review-of-item-1",
    result: "succeeded",
  };

  test.each<FindingFixWait>([
    "handoff_pending",
    "fix_running",
    "rereview_pending",
  ])(
    "leaves out a pull request whose reported review waits (%s)",
    async (wait) => {
      const { getFactory } = checkable({
        reviewStatuses: { "item-1": "reported" },
        itemRuns: { "review-of-item-1": [REVIEW_RUN] },
        findingFixWaits: { "review-run-1": wait },
      });

      expect((await getFactory()).checkablePullRequests).toEqual([]);
    },
  );

  test("leaves out a pull request whose reported review has not decided the hand-off", async () => {
    const { getFactory } = checkable({
      reviewStatuses: { "item-1": "reported" },
      itemRuns: { "review-of-item-1": [REVIEW_RUN] },
      undecidedHandoffs: ["review-run-1"],
    });

    expect((await getFactory()).checkablePullRequests).toEqual([]);
  });

  test("lists a pull request whose reported review has no run", async () => {
    const { getFactory, waitOfReads } = checkable({
      reviewStatuses: { "item-1": "reported" },
    });

    expect((await getFactory()).checkablePullRequests).toHaveLength(1);
    expect(waitOfReads).toEqual([]);
  });

  // 読めないタスクは、待っていないとする。読めれば再レビューの判断を待つ PR も、この間は挙がるので、知らせが早く出うる。
  test("lists a pull request whose wait cannot be read, and tells the error", async () => {
    const reviewed: Options = {
      reviewStatuses: { "item-1": "reported" },
      itemRuns: { "review-of-item-1": [REVIEW_RUN] },
      pendingRereviews: ["review-of-item-1"],
    };
    const readable = checkable(reviewed);
    const unreadable = checkable({
      ...reviewed,
      findingFixes: {
        waitOf: () => null,
        readWaitOf: () => {
          throw new Error("invalid row");
        },
        handoffUndecided: () => false,
      },
    });

    expect((await readable.getFactory()).checkablePullRequests).toEqual([]);
    expect((await unreadable.getFactory()).checkablePullRequests).toHaveLength(
      1,
    );
    expect(unreadable.waitErrors).toEqual([new Error("invalid row")]);
  });

  // 渡さないと決まると、待ちはなくなる。
  test("lists a pull request whose reported review decided not to hand off its findings", async () => {
    const { getFactory, waitOfReads } = checkable({
      reviewStatuses: { "item-1": "reported" },
      itemRuns: { "review-of-item-1": [REVIEW_RUN] },
    });

    expect((await getFactory()).checkablePullRequests).toHaveLength(1);
    expect(waitOfReads).toEqual(["review-of-item-1"]);
  });

  // 実行の並びは長い報告も含むので、3つの材料(投稿の待ちを含む)が使っても、読むのは1回だけにする。
  test.each([
    { name: "one run", reviewRuns: [REVIEW_RUN] },
    { name: "no run", reviewRuns: [] },
  ])(
    "reads the runs of a reported review with $name once per answer",
    async ({ reviewRuns }) => {
      const { getFactory, itemRunReads, postPendingRuns } = checkable({
        reviewStatuses: { "item-1": "reported" },
        itemRuns: { "review-of-item-1": reviewRuns },
      });

      await getFactory();
      expect(postPendingRuns).toEqual([reviewRuns]);
      expect(itemRunReads).toEqual(["item-1", "review-of-item-1"]);

      // 次の答えは、読み直す。
      await getFactory();
      expect(itemRunReads).toEqual([
        "item-1",
        "review-of-item-1",
        "item-1",
        "review-of-item-1",
      ]);
    },
  );

  test("does not read the runs of a review that is not reported", async () => {
    const { getFactory, itemRunReads } = checkable({
      reviewStatuses: { "item-1": "in_review" },
    });

    await getFactory();

    expect(itemRunReads).toEqual(["item-1"]);
  });

  test("does not read the wait of a review that is not reported", async () => {
    const { getFactory, waitOfReads } = checkable({
      reviewStatuses: { "item-1": "done" },
    });

    await getFactory();

    expect(waitOfReads).toEqual([]);
  });

  // 取り込みを控える間に修正が終わると、CI の記録が、修正の前の先頭のまま残る。
  test("leaves out a pull request whose CI was read before the latest run started", async () => {
    const { getFactory } = checkable({
      ciReadAt: new Date(NOW.getTime() - 1),
      itemRuns: { "item-1": [{ ...IN_REVIEW, id: "run-1", startedAt: NOW }] },
    });

    expect((await getFactory()).checkablePullRequests).toEqual([]);
  });

  test("lists a pull request whose CI was read after the latest run started", async () => {
    const { getFactory } = checkable({
      ciReadAt: NOW,
      itemRuns: { "item-1": [{ ...IN_REVIEW, id: "run-1", startedAt: NOW }] },
    });

    expect((await getFactory()).checkablePullRequests).toHaveLength(1);
  });

  test.each([
    { pullRequestReview: false, reviewFindingFix: true },
    { pullRequestReview: true, reviewFindingFix: false },
  ])(
    "lists a pull request awaiting a re-review that cannot start (%o)",
    async (reviewSettings) => {
      const { getFactory } = checkable({
        reviewStatuses: { "item-1": "reported" },
        pendingRereviews: ["review-of-item-1"],
        reviewSettings,
      });

      expect((await getFactory()).checkablePullRequests).toHaveLength(1);
    },
  );

  test("leaves out a pull request with a queued change request", async () => {
    const { getFactory } = checkable({ queued: QUEUED });

    expect((await getFactory()).checkablePullRequests).toEqual([]);
  });

  test("leaves out a pull request while the post of its clean review is not settled, and lists it once it is", async () => {
    const reviewed: Options = {
      reviewStatuses: { "item-1": "reported" },
      itemRuns: { "review-of-item-1": [REVIEW_RUN] },
    };
    const pending = checkable({
      ...reviewed,
      cleanReviewsAwaitingPost: ["review-of-item-1"],
    });
    const settled = checkable(reviewed);

    expect((await pending.getFactory()).checkablePullRequests).toEqual([]);
    expect((await settled.getFactory()).checkablePullRequests).toHaveLength(1);
  });

  test("leaves out an item that is no longer in review", async () => {
    const { getFactory } = checkable({
      itemStatuses: { "item-1": "running" },
    });

    expect((await getFactory()).checkablePullRequests).toEqual([]);
  });
});

// 指摘を渡す判断の記録から、本物の読み(`createFindingFixProgress`)で、確かめられる PR を決める。
describe("the pull requests that a person can check, read from the hand-off records", () => {
  const HEAD = "f".repeat(40);
  const REVIEW_RUN_ID = "review-run-1";
  const REPORT: ReviewReport = {
    outcome: "reviewed",
    stopReason: null,
    summary: "Done.",
    findings: [
      {
        path: null,
        line: null,
        label: "must",
        depth: null,
        aspect: null,
        title: "T",
        body: "B",
        checked: [],
      },
    ],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: HEAD,
    mode: "executing",
    executed: true,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };
  const CANDIDATE: HandoffCandidate = {
    runId: REVIEW_RUN_ID,
    reviewItemId: "review-of-item-1",
    pullRequest: {
      id: "PR_1",
      repository: "acme/web",
      repositoryId: "R_1",
      number: 7,
      url: "https://github.com/acme/web/pull/7",
    },
    report: REPORT,
    findingCount: 1,
    trusted: true,
    allowedMode: "executing",
    post: "posted",
    postRequested: false,
    finishedAt: NOW,
    rounds: 0,
  };

  // 判断の記録。null の間は、まだ判断していない。
  function setUpWithRecords(records: { outcome: HandoffOutcome | null }) {
    const settings = {
      ...DEFAULT_FACTORY_SETTINGS,
      pullRequestReview: true,
      reviewFindingFix: true,
    };
    const findingFixes = createFindingFixProgress({
      entries: { listByReviewRun: () => [] },
      handoffs: {
        findByRunId: () =>
          records.outcome === null
            ? undefined
            : { outcome: records.outcome, findingCount: 1, decidedAt: NOW },
        findUndecided: () => (records.outcome === null ? CANDIDATE : undefined),
      },
      fixRereviews: { listByWorkItem: () => new Map() },
      changeRequests: { findQueued: () => undefined },
      workItems: {
        findById: (id) => ({
          ...workItem(id),
          status: id === "review-of-item-1" ? "reported" : "in_review",
        }),
      },
      pullRequests: { findByWorkItem: () => undefined },
      origins: {
        originForHandoff: () => ({
          item: { ...workItem("item-1"), status: "in_review" },
          originRunId: "run-0",
          verified: true,
          current: true,
        }),
      },
      runs: { lastPushedSha: () => HEAD },
      clock: { now: () => NOW },
      settings: { get: () => settings },
      findingHolds: { labelOf: () => "present" },
      factoryStops: () => [],
      onError: (error) => {
        throw error;
      },
    });
    return setUp({
      inReviewRuns: [
        {
          ...RUNNING,
          id: "run-0",
          result: "succeeded",
          prNumber: 7,
          workItemKind: "feature",
        },
      ],
      itemStatuses: { "item-1": "in_review" },
      ciFinished: { "run-0": HEAD },
      reviewSettings: { pullRequestReview: true, reviewFindingFix: true },
      reviewStatuses: { "item-1": "reported" },
      itemRuns: {
        "review-of-item-1": [
          {
            ...RUNNING,
            id: REVIEW_RUN_ID,
            workItemId: "review-of-item-1",
            result: "succeeded",
          },
        ],
      },
      findingFixes,
    });
  }

  // 記録からは GitHub を読みに行ける場合。人の出番の読み(`waitOf`)は待たないが、判断はまだ書かれていない。
  test("leaves out a pull request whose review with findings has not decided the hand-off", async () => {
    const { getFactory } = setUpWithRecords({ outcome: null });

    expect((await getFactory()).checkablePullRequests).toEqual([]);
  });

  test("lists a pull request once the review decided not to hand off its findings", async () => {
    const records: { outcome: HandoffOutcome | null } = { outcome: null };
    const { getFactory } = setUpWithRecords(records);
    await getFactory();
    records.outcome = "no_findings";

    expect(
      (await getFactory()).checkablePullRequests.map((entry) => entry.key),
    ).toEqual([`checkable:run-0:${HEAD}`]);
  });
});

describe("a surge of internal errors", () => {
  test("is what needs a person until it ends", async () => {
    const { getFactory } = setUp({
      surge: { startedAt: NOW, threshold: 20, endedAt: null },
    });

    expect((await getFactory()).attention).toEqual([
      {
        key: `internal_error_surge:${NOW.getTime()}`,
        kind: "internal_error_surge",
        startedAt: NOW.toISOString(),
      },
    ]);
  });
});
