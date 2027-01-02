import { describe, expect, test } from "bun:test";

import { factoryStopsOf } from "@/server/application/factory-stops";
import {
  type PausedRunFixture,
  toPausedRuns,
} from "@/server/application/paused-run.test-support";
import type { CiRepair } from "@/server/application/ports/ci-repair-store";
import type { FixRereviewState } from "@/server/application/ports/fix-rereview-store";
import type { Run } from "@/server/application/ports/run-repository";
import { createPullRequestWaits } from "@/server/application/pull-request-waits";
import { createStartBlocks } from "@/server/application/start-blocks";
import type {
  ChangeRequest,
  ChangeRequestEntryKind,
} from "@/server/domain/change-request";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { FindingFixWait } from "@/server/domain/finding-fix-status";
import type { InputRequest } from "@/server/domain/input-request";
import type { Product } from "@/server/domain/product";
import type {
  FactoryWait,
  PullRequestWait,
} from "@/server/domain/pull-request-wait";
import type { RepositoryDenial } from "@/server/domain/repository-access";
import {
  MAX_AUTO_RESUMES_AFTER_STOP,
  type PauseReason,
} from "@/server/domain/run";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-03T09:00:00.000Z");
const LATER = new Date("2026-12-03T10:00:00.000Z");

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 1,
  title: "Add a wait",
  kind: "feature",
  description: "",
  productId: "product-1",
  effectiveProductId: "product-1",
  repository: null,
  status: "in_review",
  position: 0,
  createdAt: NOW,
  updatedAt: NOW,
};

const REVIEW_ITEM: WorkItem = {
  ...ITEM,
  id: "review-1",
  number: 2,
  kind: "review",
  source: "github_pull_request",
};

const PRODUCT: Product = {
  id: "product-1",
  name: "Web",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [{ id: "repo-1", fullName: "acme/web", githubId: null }],
  extension: null,
  workItemCount: 1,
};

const ORIGIN_RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: NOW,
  startSha: null,
  phase: "publishing",
  fixCount: 0,
  result: "succeeded",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: NOW,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: 7,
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

const REVIEW_RUN: Run = {
  ...ORIGIN_RUN,
  id: "review-run-1",
  workItemId: "review-1",
  prNumber: null,
};

const STOP: InputRequest = {
  id: "input-1",
  workItemId: "review-1",
  runId: "review-run-1",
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
};

// 待ちは、中身の種別だけで決まるので、出どころは持たせない。
function requestOf(kind: ChangeRequestEntryKind): ChangeRequest {
  return {
    id: "request-1",
    workItemId: "item-1",
    originRunId: "run-1",
    entries: [
      { id: "entry-1", kind, body: "Fix it.", github: null, reply: null },
    ],
    requestedAt: NOW,
    runId: null,
    withdrawnAt: null,
  };
}

type Mark = Parameters<ReturnType<typeof createStartBlocks>["set"]>[1];
type Wait = Parameters<ReturnType<typeof createStartBlocks>["setWait"]>[1];

type Options = {
  /** レビューのタスクの状態。省くと、レビューのタスクがない。 */
  readonly review?: WorkItemStatus;
  readonly reviewItem?: Partial<WorkItem>;
  /** レビューのタスクに、実行がないか。 */
  readonly reviewRunGone?: boolean;
  /** レビューのタスクを、引いた後に削除したか。 */
  readonly reviewGone?: boolean;
  readonly rereview?: boolean;
  /** レビューのタスクに付いた、確かめの印と待ちの印。 */
  readonly reviewMark?: Mark;
  readonly reviewWait?: Wait;
  /** 並んでいる修正依頼の、中身の種別。省くと、並んでいない。 */
  readonly request?: ChangeRequestEntryKind;
  readonly denied?: RepositoryDenial;
  readonly itemWait?: Wait;
  /** 枠を使っている実行との、今の重なり。印とは別に決まる。 */
  readonly overlap?: "repository_busy" | "pull_request_busy";
  /** 更新の準備のために、新しい作業の開始を止めているか。 */
  readonly held?: boolean;
  /** 自動の更新を予約できるか。 */
  readonly updatePending?: boolean;
  /** 枠が全部使われているか。 */
  readonly busy?: boolean;
  readonly label?: "present" | "gone" | "unread";
  readonly reviewHeld?: boolean;
  readonly autoRun?: boolean;
  readonly findingFix?: boolean;
  readonly reviewOn?: boolean;
  readonly usage?: "usage_limited" | "usage_threshold";
  readonly paused?: Partial<PausedRunFixture>;
  /** 一時停止の実行の並びで、レビューの実行より先に並ぶ、別のタスクの実行。 */
  readonly pausedBefore?: PausedRunFixture;
  /** 止まりの答えた時刻。null は、まだ答えていない。省くと、開いた止まりがない。 */
  readonly answeredAt?: Date | null;
  readonly findingFixWait?: FindingFixWait;
  readonly handoffUndecided?: boolean;
  readonly rereviewUndecided?: boolean;
  /** レビューのタスクの実行ごとの、再レビューの状態。省くと、`rereviewUndecided` で決まる。 */
  readonly rereviewStates?: readonly FixRereviewState[];
  /** 再レビューの判断の記録を読むと投げる例外。省くと、投げない。 */
  readonly rereviewError?: Error;
  /** 例外の出し先。省くと、受けた例外をそのまま投げる。 */
  readonly onError?: (error: unknown) => void;
  readonly postPending?: boolean;
  /** 投稿の記録を読むと、例外を投げる。 */
  readonly postUnreadable?: boolean;
  /** PR が既定のブランチと衝突しているか。 */
  readonly conflicting?: boolean;
  /** 衝突の自動の解消が、レビューだけを待っている印。 */
  readonly awaitsReview?: boolean;
  /** 指摘の修正の待ちを読むと、例外を投げる。 */
  readonly unreadable?: boolean;
  /** いちばん新しい実行の再レビューの行が、正しくないときの例外。指摘の修正の待ちの読みも、これに当たる。 */
  readonly latestRereviewError?: Error;
  /** 片づいていない CI の失敗。省くと、CI は落ちていない。 */
  readonly ciFailure?: Pick<CiRepair, "state" | "reason"> & {
    /** 先頭の CI が動いているか。省くと、動いていない。 */
    readonly ciRunning?: boolean;
  };
  /** 実行の並びを読んだタスクの ID を、書き足す先。 */
  readonly runReads?: string[];
};

// 利用の理由の選択から、最後の利用の知らせを作る。
function rateLimitOf(usage: Options["usage"]) {
  if (usage === undefined) return null;
  return {
    recordedAt: NOW,
    info: {
      status: usage === "usage_limited" ? "rejected" : "allowed_warning",
      resetsAt: LATER,
      limitType: "seven_day",
      observedAt: NOW,
      windows: [{ key: "seven_day", utilization: 0.99, resetsAt: LATER }],
    },
  } as const;
}

function setUp(options: Options = {}) {
  const blocks = createStartBlocks();
  if (options.reviewMark) blocks.set("review-1", options.reviewMark);
  if (options.reviewWait) blocks.setWait("review-1", options.reviewWait);
  if (options.denied) {
    blocks.set("item-1", { reason: options.denied, repository: "acme/web" });
  }
  if (options.itemWait) blocks.setWait("item-1", options.itemWait);
  const status = options.review;
  const autoRun = options.autoRun ?? true;
  const label = options.label ?? "present";
  return createPullRequestWaits({
    ciRepair: (originRunId) =>
      originRunId === ORIGIN_RUN.id && options.ciFailure !== undefined
        ? {
            id: "repair-1",
            workItemId: "item-1",
            originRunId,
            headSha: "a".repeat(40),
            cause: null,
            rerun: null,
            detectedAt: NOW,
            diagnosedAt: null,
            finishedAt: null,
            ciRunning: false,
            ...options.ciFailure,
          }
        : undefined,
    workItems: {
      findById: (id) =>
        id === "review-1" && status !== undefined && options.reviewGone !== true
          ? { ...REVIEW_ITEM, status, ...options.reviewItem }
          : undefined,
    },
    products: {
      findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined),
    },
    runs: {
      listByWorkItem: (id) => {
        options.runReads?.push(id);
        return [REVIEW_RUN];
      },
      listLatest: (ids) =>
        new Map(
          ids
            .filter((id) => id === "review-1" && options.reviewRunGone !== true)
            .map((id) => [id, { id: REVIEW_RUN.id }] as const),
        ),
      listPaused: () =>
        options.paused === undefined
          ? []
          : toPausedRuns([
              ...(options.pausedBefore === undefined
                ? []
                : [options.pausedBefore]),
              {
                ...REVIEW_RUN,
                result: "paused",
                pausedAt: NOW,
                ...options.paused,
              },
            ]),
    },
    changeRequests: {
      findQueued: () =>
        options.request === undefined ? undefined : requestOf(options.request),
    },
    inputRequests: {
      findOpen: () =>
        options.answeredAt === undefined
          ? undefined
          : { ...STOP, answeredAt: options.answeredAt },
    },
    fixRereviews: {
      listByWorkItem: () => {
        if (options.rereviewError !== undefined) throw options.rereviewError;
        if (options.rereviewStates !== undefined) {
          return new Map(
            options.rereviewStates.map((state, index) => [
              `review-run-${index}`,
              state,
            ]),
          );
        }
        return new Map<string, FixRereviewState>(
          options.rereviewUndecided === true
            ? [["review-run-0", { kind: "pending" }]]
            : [],
        );
      },
    },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        autoRun,
        reviewFindingFix: options.findingFix ?? true,
        pullRequestReview: options.reviewOn ?? true,
      }),
    },
    blocks,
    findingHolds: { labelOf: () => (label === "unread" ? undefined : label) },
    reviewHold: () => options.reviewHeld ?? false,
    reviewLinks: {
      // 今の PR(`ORIGIN_RUN`)のレビューだけを返す。別の PR で引く誤りを、テストの失敗として出すため。
      reviewItemsOf: (item, { prNumber }) => ({
        items:
          status === undefined ||
          item.id !== "item-1" ||
          prNumber !== ORIGIN_RUN.prNumber
            ? []
            : [
                { ...REVIEW_ITEM, status, ...options.reviewItem },
                { ...REVIEW_ITEM, id: "review-0", status: "running" },
              ],
        verified: true,
      }),
    },
    pullRequests: {
      findByWorkItem: () => ({
        id: "PR_1",
        repository: "acme/web",
        repositoryId: "R_1",
        number: 7,
        url: "https://github.com/acme/web/pull/7",
        headShaAtLabel: null,
        superseded: false,
        rereviewPending: options.rereview === true ? "fix" : null,
        relabelKept: false,
      }),
    },
    conflicts: {
      has: (id) => id === ORIGIN_RUN.id && options.conflicting === true,
      awaitsReview: () => options.awaitsReview ?? false,
    },
    findingFixes: {
      readWaitOf: ({ runId }, onInvalidRereview) => {
        if (options.unreadable === true) throw new Error("invalid row");
        if (options.latestRereviewError !== undefined) {
          if (onInvalidRereview === undefined) {
            throw options.latestRereviewError;
          }
          onInvalidRereview(options.latestRereviewError);
        }
        return runId === REVIEW_RUN.id
          ? (options.findingFixWait ?? null)
          : null;
      },
      handoffUndecided: () => options.handoffUndecided ?? false,
    },
    cleanReviews: {
      postPending: () => {
        if (options.postUnreadable === true) throw new Error("invalid post");
        return options.postPending ?? false;
      },
    },
    automatedIdle: () => (autoRun ? options.usage : "auto_run_off"),
    // 着手の確かめと同じ本物で決める。並びを、テストに写さないため。
    factoryStops: (humanWork) =>
      factoryStopsOf(
        {
          hold: { active: () => options.held ?? false },
          update: { canReserveAutomatic: () => options.updatePending ?? false },
          status: { lastRateLimit: () => rateLimitOf(options.usage) },
          clock: { now: () => NOW },
          runs: { listRunning: () => [], findById: () => undefined },
          control: { activeRunIds: () => (options.busy ? ["run-9"] : []) },
        },
        {
          humanWork,
          settings: { ...DEFAULT_FACTORY_SETTINGS, autoRun, parallelRuns: 1 },
          paused: [],
        },
      ),
    overlapOf: () => options.overlap,
    clock: { now: () => NOW },
    // 渡さなければ、投げ直す。本体が例外を null に変えるので、テストの書き損じを、失敗として出すため。
    onError:
      options.onError ??
      ((error) => {
        throw error;
      }),
  });
}

function waitOf(options: Options, item: Partial<WorkItem> = {}) {
  return setUp(options).waitOf({ ...ITEM, ...item }, [ORIGIN_RUN]);
}

describe("waitOf", () => {
  test("waits for nothing without a review and a change request", () => {
    expect(waitOf({})).toBeNull();
  });

  test.each<[string, Partial<WorkItem>]>([
    ["is not in review", { status: "running" }],
    ["is the initial setup", { kind: "setup" }],
  ])("tells nothing for an item that %s", (_case, item) => {
    expect(waitOf({ review: "running" }, item)).toBeNull();
  });

  test.each<[string, Options, string]>([
    ["runs", { review: "running" }, "reviewing"],
    ["waits for a slot", { review: "todo" }, "review_queued"],
    [
      "waits for a slot to run again",
      { review: "todo", rereview: true },
      "rereview_pending",
    ],
    [
      "has findings that are being fixed",
      { review: "reported", findingFixWait: "fix_running" },
      "fix_running",
    ],
    [
      "has not decided the hand-off",
      { review: "reported", handoffUndecided: true },
      "handoff_undecided",
    ],
    [
      "has not decided the re-review",
      { review: "reported", rereviewUndecided: true },
      "rereview_undecided",
    ],
    [
      "waits for its post",
      { review: "reported", postPending: true },
      "review_post_pending",
    ],
    [
      "was resumed by a person",
      {
        review: "paused",
        autoRun: false,
        paused: { pauseReason: "user", resumeRequestedAt: NOW },
      },
      "review_paused",
    ],
    [
      "resumes by itself",
      { review: "paused", paused: { pauseReason: "factory_stopped" } },
      "review_paused",
    ],
    [
      "was answered",
      { review: "awaiting_input", autoRun: false, answeredAt: NOW },
      "review_awaiting_input",
    ],
  ])("leaves a review that %s to the factory", (_case, options, reason) => {
    expect<unknown>(waitOf(options)).toEqual({
      reason,
      cause: null,
      actor: "factory",
    });
  });

  test.each([{ findingFix: false }, { reviewOn: false }])(
    "does not wait for a re-review that cannot start (%o)",
    (settings) => {
      expect(
        waitOf({ review: "reported", rereviewUndecided: true, ...settings }),
      ).toBeNull();
    },
  );

  const ACCESS: Mark = { reason: "no_push", repository: "acme/web" };

  test.each<[string, Options, string, string, "person" | "factory"]>([
    [
      "the auto run is off",
      { autoRun: false },
      "review_blocked",
      "auto_run_off",
      "person",
    ],
    [
      "the start time has not come",
      { reviewItem: { startAfter: LATER } },
      "review_blocked",
      "scheduled",
      "factory",
    ],
    [
      "the CI runs",
      { reviewWait: "ci_running" },
      "review_queued",
      "ci_running",
      "factory",
    ],
    [
      "another run works on the pull request",
      { reviewWait: "pull_request_busy" },
      "review_queued",
      "pull_request_busy",
      "factory",
    ],
    [
      "the usage is high",
      { usage: "usage_threshold" },
      "review_queued",
      "usage_threshold",
      "factory",
    ],
    [
      "the usage limit is reached",
      { usage: "usage_limited" },
      "review_queued",
      "usage_limited",
      "factory",
    ],
    [
      "the extension repository cannot be read",
      {
        reviewMark: { reason: "extension_unavailable", githubId: "X_ext" },
      },
      "review_blocked",
      "extension_unavailable",
      "factory",
    ],
    [
      "the CI runs, also while the extension repository cannot be read",
      {
        reviewMark: { reason: "extension_unavailable", githubId: "X_ext" },
        reviewWait: "ci_running",
      },
      "review_queued",
      "ci_running",
      "factory",
    ],
    [
      "the extension repository must not be used",
      { reviewMark: { reason: "extension_denied", githubId: "X_ext" } },
      "review_blocked",
      "extension_denied",
      "person",
    ],
    [
      "the extension repository must not be used, also while the CI runs",
      {
        reviewMark: { reason: "extension_denied", githubId: "X_ext" },
        reviewWait: "ci_running",
      },
      "review_blocked",
      "extension_denied",
      "person",
    ],
    [
      "the item has no product",
      { reviewItem: { effectiveProductId: null } },
      "review_blocked",
      "no_product",
      "person",
    ],
    [
      "the repository cannot be used",
      { reviewMark: ACCESS },
      "review_blocked",
      "no_push",
      "person",
    ],
    [
      "the repository cannot be used, also while the CI runs",
      { reviewMark: ACCESS, reviewWait: "ci_running" },
      "review_blocked",
      "no_push",
      "person",
    ],
  ])(
    "tells that a queued review does not start because %s",
    (_case, options, reason, cause, actor) => {
      expect<unknown>(waitOf({ review: "todo", ...options })).toEqual({
        reason,
        cause,
        actor,
      });
    },
  );

  test("tells no blocker for a queued review whose item is gone", () => {
    expect(
      waitOf({ review: "todo", reviewGone: true, reviewWait: "ci_running" }),
    ).toEqual({ reason: "review_queued", cause: null, actor: "factory" });
  });

  test.each<[string, PauseReason, Options, string, "person" | "factory"]>([
    ["a person paused it", "user", {}, "paused_by_person", "person"],
    [
      "a person has to decide",
      "ci_files_changed",
      {},
      "resume_needed",
      "person",
    ],
    [
      "the auto run is off",
      "factory_stopped",
      { autoRun: false },
      "auto_run_off",
      "person",
    ],
    [
      "the usage limit is reached",
      "usage_limit",
      { usage: "usage_limited" },
      "usage_limited",
      "factory",
    ],
    [
      "another run uses the repository",
      "factory_stopped",
      { reviewWait: "repository_busy" },
      "repository_busy",
      "factory",
    ],
  ])(
    "tells that a paused review does not go on because %s",
    (_case, pauseReason, options, cause, actor) => {
      expect<unknown>(
        waitOf({ review: "paused", paused: { pauseReason }, ...options }),
      ).toEqual({ reason: "review_paused", cause, actor });
    },
  );

  test("tells that a person resumes a review that the factory resumed too often", () => {
    expect(
      waitOf({
        review: "paused",
        paused: {
          pauseReason: "factory_stopped",
          autoResumes: MAX_AUTO_RESUMES_AFTER_STOP,
        },
      })?.cause,
    ).toBe("resume_needed");
  });

  test("reads the paused run of the review itself, not of another item", () => {
    expect(
      waitOf({
        review: "paused",
        paused: { pauseReason: "factory_stopped" },
        pausedBefore: {
          ...REVIEW_RUN,
          id: "other-run",
          workItemId: "other-item",
          result: "paused",
          pauseReason: "user",
          pausedAt: NOW,
        },
      }),
    ).toEqual({ reason: "review_paused", cause: null, actor: "factory" });
  });

  test("tells that a person resumes a paused review whose run is gone", () => {
    expect(waitOf({ review: "paused" })?.cause).toBe("resume_needed");
  });

  test.each<[string, Options]>([
    ["waits for the answer", { answeredAt: null }],
    ["has no open stop", {}],
  ])("tells that a person answers a review that %s", (_case, options) => {
    expect(waitOf({ review: "awaiting_input", ...options })).toEqual({
      reason: "review_awaiting_input",
      cause: "answer_needed",
      actor: "person",
    });
  });

  test("tells the change request that a person moves before the review that the factory moves", () => {
    expect(
      waitOf({
        review: "reported",
        findingFixWait: "fix_queued",
        request: "review_finding",
        denied: "no_push",
      }),
    ).toEqual({
      reason: "change_request_blocked",
      cause: "repository_unavailable",
      actor: "person",
    });
  });

  // 着手の確かめが、ファクトリー全体の理由で始めない間の、待ちと理由。
  const STOPS = [
    ["held", { held: true }],
    ["update_pending", { updatePending: true }],
  ] as const;
  const WAITING: readonly [Options, PullRequestWait["reason"]][] = [
    [{ request: "screen" }, "change_request_queued"],
    [{ review: "todo" }, "review_queued"],
    [
      { review: "paused", paused: { pauseReason: "factory_stopped" } },
      "review_paused",
    ],
    [{ review: "awaiting_input", answeredAt: NOW }, "review_awaiting_input"],
  ];

  test.each(
    STOPS.flatMap(([cause, stop]) =>
      WAITING.map(([options, reason]) => ({ cause, stop, options, reason })),
    ),
  )(
    "tells $cause for $reason while the factory starts nothing",
    ({ cause, stop, options, reason }) => {
      expect(waitOf({ ...options, ...stop })).toEqual({
        reason,
        cause,
        actor: "factory",
      });
    },
  );

  test.each<[string, Options, string]>([
    [
      "the update before the CI",
      { review: "todo", reviewWait: "ci_running", updatePending: true },
      "update_pending",
    ],
    [
      "the hold before another run on the repository",
      {
        review: "paused",
        paused: { pauseReason: "factory_stopped" },
        reviewWait: "repository_busy",
        held: true,
      },
      "held",
    ],
    [
      "the hold before the CI, also while the extension repository cannot be read",
      {
        review: "todo",
        reviewMark: { reason: "extension_unavailable", githubId: "X_ext" },
        reviewWait: "ci_running",
        held: true,
      },
      "held",
    ],
    [
      "the start time before the hold and the CI",
      {
        review: "todo",
        reviewItem: { startAfter: LATER },
        reviewWait: "ci_running",
        held: true,
      },
      "scheduled",
    ],
    [
      "what a person solves before the hold and the CI",
      {
        review: "todo",
        reviewMark: ACCESS,
        reviewWait: "ci_running",
        held: true,
      },
      "no_push",
    ],
  ])("tells for a review %s", (_case, options, cause) => {
    expect<unknown>(waitOf(options)?.cause).toBe(cause);
  });

  // 指摘の修正の待ちは、`FindingFixProgress` が、止めているものまで決める。
  test.each<[FindingFixWait, Options, string]>([
    ["fix_update_hold", { held: true }, "held"],
    ["fix_update_pending", { updatePending: true }, "update_pending"],
  ])(
    "tells the update that holds the queued fix (%s)",
    (findingFixWait, stop, cause) => {
      const options: Options = {
        review: "reported",
        request: "review_finding",
        findingFixWait,
        ...stop,
      };

      expect<unknown>(waitOf(options)).toEqual({
        reason: findingFixWait,
        cause,
        actor: "factory",
      });
      expect<unknown>(
        setUp(options).factoryWaitOf(ITEM, () => [ORIGIN_RUN]),
      ).toEqual({ reason: findingFixWait, reviewNumber: 2 });
    },
  );

  test("tells that a change request waits for a slot", () => {
    expect(waitOf({ request: "screen" })).toEqual({
      reason: "change_request_queued",
      cause: null,
      actor: "factory",
    });
  });
});

describe("waitOf for what the records do not have", () => {
  test("does not look for a review without a pull request", () => {
    const waits = setUp({ review: "running" });

    expect([
      waits.waitOf(ITEM, []),
      waits.waitOf(ITEM, [{ ...ORIGIN_RUN, prNumber: null }]),
    ]).toEqual([null, null]);
  });

  test("does not wait for a reported review that has no run", () => {
    expect(
      waitOf({
        review: "reported",
        reviewRunGone: true,
        findingFixWait: "fix_running",
        handoffUndecided: true,
      }),
    ).toBeNull();
  });

  test("tells nothing, and hands the error to onError, when a row cannot be read", () => {
    const errors: unknown[] = [];

    expect(
      waitOf({
        review: "reported",
        unreadable: true,
        rereviewUndecided: true,
        onError: (error) => errors.push(error),
      }),
    ).toBeNull();
    expect(errors).toEqual([new Error("invalid row")]);
  });
});

describe("factoryWaitOf", () => {
  function factoryWaitOf(
    options: Options,
    item: Partial<WorkItem> = {},
    runs: readonly Run[] = [ORIGIN_RUN],
  ) {
    return setUp(options).factoryWaitOf({ ...ITEM, ...item }, () => runs);
  }

  // 待つものがない PR。CI は待ちの材料にないので、CI だけを待つ PR も、ここに入る。
  test("leaves a pull request that waits for nothing to the person", () => {
    expect(factoryWaitOf({ review: "reported" })).toBeNull();
  });

  test.each<[string, Options]>([
    ["the auto run is off", { review: "todo", autoRun: false }],
    [
      "a person paused the review",
      { review: "paused", paused: { pauseReason: "user" } },
    ],
    [
      "the review waits for an answer",
      { review: "awaiting_input", answeredAt: null },
    ],
    [
      "a person has to allow the change request",
      { review: "running", request: "review_finding", label: "gone" },
    ],
    [
      "the review waits for its start time",
      { review: "todo", reviewItem: { startAfter: LATER } },
    ],
    [
      "the extension repository must not be used",
      {
        review: "todo",
        reviewMark: { reason: "extension_denied", githubId: "X_ext" },
      },
    ],
  ])("leaves the pull request to the person when %s", (_case, options) => {
    expect(factoryWaitOf(options)).toBeNull();
  });

  test.each<[string, Options, string]>([
    ["the review runs", { review: "running" }, "reviewing"],
    [
      "the review waits for the CI",
      { review: "todo", reviewWait: "ci_running" },
      "review_queued",
    ],
    [
      "the extension repository cannot be read",
      {
        review: "todo",
        reviewMark: { reason: "extension_unavailable", githubId: "X_ext" },
      },
      "review_blocked",
    ],
    [
      "the findings are being fixed",
      { review: "reported", findingFixWait: "fix_running" },
      "fix_running",
    ],
    [
      "the re-review waits",
      { review: "todo", rereview: true },
      "rereview_pending",
    ],
    [
      "the re-review is not decided",
      { review: "in_review", rereviewUndecided: true },
      "rereview_undecided",
    ],
    [
      "the hand-off is not decided",
      { review: "reported", handoffUndecided: true },
      "handoff_undecided",
    ],
    [
      "the post of the review is not settled",
      { review: "reported", postPending: true },
      "review_post_pending",
    ],
    [
      "the review resumes by itself",
      { review: "paused", paused: { pauseReason: "factory_stopped" } },
      "review_paused",
    ],
    [
      "the review was answered",
      { review: "awaiting_input", answeredAt: NOW },
      "review_awaiting_input",
    ],
  ])(
    "tells the review when the factory moves it because %s",
    (_case, options, reason) => {
      expect<unknown>(factoryWaitOf(options)).toEqual({
        reason,
        reviewNumber: 2,
      });
    },
  );

  const QUEUED = {
    reason: "change_request_queued",
    reviewNumber: null,
  } as const;

  // 短い止めのたびに、一覧の区切りが変わらないようにするため。
  test.each<[string, Options]>([
    ["a queued request", { request: "screen" }],
    ["a queued resolution", { request: "auto_conflict", conflicting: true }],
    ["a queued review", { review: "todo" }],
    [
      "a review that waits for the CI",
      { review: "todo", reviewWait: "ci_running" },
    ],
    [
      "a review that waits for its start time",
      { review: "todo", reviewItem: { startAfter: LATER } },
    ],
    [
      "a paused review",
      { review: "paused", paused: { pauseReason: "factory_stopped" } },
    ],
    ["nothing to wait for", { review: "reported" }],
  ])(
    "does not change while the factory starts nothing: %s",
    (_case, options) => {
      const before = factoryWaitOf(options);

      expect([
        factoryWaitOf({ ...options, held: true }),
        factoryWaitOf({ ...options, updatePending: true }),
      ]).toEqual([before, before]);
    },
  );

  test.each<[string, Options]>([
    ["waits for a slot", { request: "screen" }],
    [
      "waits for the usage limit",
      { request: "screen", usage: "usage_limited" },
    ],
    [
      "comes before the review that waits for its start time",
      {
        request: "screen",
        review: "todo",
        reviewItem: { startAfter: LATER },
      },
    ],
    [
      "is a resolution that waits for the findings of the review",
      { request: "auto_conflict", reviewHeld: true, conflicting: true },
    ],
  ])("tells a change request that %s", (_case, options) => {
    expect(factoryWaitOf(options)).toEqual(QUEUED);
  });

  test("leaves a conflict that a person moves to the person, also while the review runs", () => {
    expect(factoryWaitOf({ review: "running", conflicting: true })).toBeNull();
  });

  test.each<[string, Options]>([
    ["the resolution waits for the review", { awaitsReview: true }],
    ["a person asked for a change", { request: "screen" }],
  ])("does not hold a conflict when %s", (_case, options) => {
    expect(
      factoryWaitOf({ review: "running", conflicting: true, ...options }),
    ).toEqual({ reason: "reviewing", reviewNumber: 2 });
  });

  test("tells the change request of a person in a conflict without a review", () => {
    expect(factoryWaitOf({ conflicting: true, request: "screen" })).toEqual(
      QUEUED,
    );
  });

  test("leaves a conflict to the person when the resolution does not start by itself", () => {
    expect(
      factoryWaitOf({
        conflicting: true,
        request: "auto_conflict",
        usage: "usage_threshold",
      }),
    ).toBeNull();
  });

  // GitHub のコメントも、人が頼み終えたものである。使用率で待つ間も、下がればひとりでに始まる。
  test.each<[ChangeRequestEntryKind, Options]>([
    ["review_comment", {}],
    ["review", {}],
    ["issue_comment", {}],
    ["issue_comment", { usage: "usage_threshold" }],
    ["issue_comment", { usage: "usage_limited" }],
  ])(
    "tells the change request from GitHub in a conflict (%s, %o)",
    (request, options) => {
      expect(factoryWaitOf({ conflicting: true, request, ...options })).toEqual(
        QUEUED,
      );
    },
  );

  test("leaves a conflict to the person when the auto run is off for a request from GitHub", () => {
    expect(
      factoryWaitOf({
        conflicting: true,
        request: "issue_comment",
        autoRun: false,
      }),
    ).toBeNull();
  });

  test("leaves a conflict to the person when the change request of a person cannot start", () => {
    expect(
      factoryWaitOf({
        conflicting: true,
        request: "screen",
        denied: "no_push",
      }),
    ).toBeNull();
  });

  // 印は、PR を作った実行に付く。最後の実行が修正の実行でも、元の実行で引く。
  test("reads the conflict and the review from the run that made the pull request", () => {
    const revision = {
      ...ORIGIN_RUN,
      id: "run-2",
      originRunId: "run-1",
      prNumber: null,
    };

    expect([
      factoryWaitOf({ review: "running" }, {}, [revision, ORIGIN_RUN])?.reason,
      factoryWaitOf({ review: "running", conflicting: true }, {}, [
        revision,
        ORIGIN_RUN,
      ]),
    ]).toEqual(["reviewing", null]);
  });

  test("tells a change request of an item without a run", () => {
    expect(factoryWaitOf({ request: "screen" }, {}, [])).toEqual(QUEUED);
  });

  test.each<[string, Partial<WorkItem>]>([
    ["is not in review", { status: "running" }],
    ["is the initial setup", { kind: "setup" }],
  ])("does not read the runs of an item that %s", (_case, item) => {
    let reads = 0;
    const wait = setUp({ review: "running" }).factoryWaitOf(
      { ...ITEM, ...item },
      () => {
        reads += 1;
        return [ORIGIN_RUN];
      },
    );

    expect([wait, reads]).toEqual([null, 0]);
  });

  // 実行の並びは長い報告も含むので、投稿の待ちを確かめるときだけ読む。
  test("reads the runs of the review only to look at its post", () => {
    const early: string[] = [];
    const late: string[] = [];
    factoryWaitOf({
      review: "reported",
      findingFixWait: "fix_running",
      runReads: early,
    });
    factoryWaitOf({ review: "reported", runReads: late });

    expect([early, late]).toEqual([[], ["review-1"]]);
  });

  test("keeps an item that cannot be read in the turn of the person, also with a queued change request", () => {
    const errors: unknown[] = [];

    expect(
      factoryWaitOf({
        review: "reported",
        unreadable: true,
        request: "screen",
        onError: (error) => errors.push(error),
      }),
    ).toBeNull();
    expect(errors).toEqual([new Error("invalid row")]);
  });

  test("keeps an item whose post cannot be read in the turn of the person, also with a queued change request", () => {
    const errors: unknown[] = [];

    expect(
      factoryWaitOf({
        review: "reported",
        postUnreadable: true,
        request: "screen",
        onError: (error) => errors.push(error),
      }),
    ).toBeNull();
    expect(errors).toEqual([new Error("invalid post")]);
  });

  test("keeps an item whose runs cannot be read in the turn of the person", () => {
    const errors: unknown[] = [];
    const wait = setUp({
      request: "screen",
      onError: (error) => errors.push(error),
    }).factoryWaitOf(ITEM, () => {
      throw new Error("invalid run");
    });

    expect([wait, errors]).toEqual([null, [new Error("invalid run")]]);
  });
});

describe("waitOf with a re-review record that cannot be read", () => {
  test.each<[string, Options, PullRequestWait["reason"] | undefined]>([
    ["nothing for a reported review", { review: "reported" }, undefined],
    ["nothing for a review in review", { review: "in_review" }, undefined],
    [
      "the hand-off",
      { review: "reported", handoffUndecided: true },
      "handoff_undecided",
    ],
    [
      "the post",
      { review: "reported", postPending: true },
      "review_post_pending",
    ],
    [
      "the change request",
      { review: "reported", request: "screen" },
      "change_request_queued",
    ],
  ])(
    "hands the error to onError and waits for %s",
    (_case, options, reason) => {
      const rereviewError = new Error("Invalid fix re-review row");
      const errors: unknown[] = [];

      const wait = waitOf({
        ...options,
        rereviewError,
        onError: (error) => errors.push(error),
      });

      expect(wait?.reason).toBe(reason);
      expect(errors).toEqual([rereviewError]);
    },
  );
});

describe("waitOf with an invalid re-review row", () => {
  const error = new Error("Invalid fix re-review row");

  test.each<[string, FixRereviewState, PullRequestWait["reason"] | undefined]>([
    [
      "still waits for another run that is not decided",
      { kind: "pending" },
      "rereview_undecided",
    ],
    [
      "waits for nothing when the other run is decided",
      { kind: "decided", outcome: "started" },
      undefined,
    ],
  ])("hands the error to onError and %s", (_case, other, reason) => {
    const errors: unknown[] = [];

    const wait = waitOf({
      review: "reported",
      rereviewStates: [{ kind: "invalid", error }, other],
      onError: (each) => errors.push(each),
    });

    expect(wait?.reason).toBe(reason);
    expect(errors).toEqual([error]);
  });

  // いちばん新しい実行の行は、指摘の修正の待ちの読みにも当たる。そこで止まると、ほかの待ちが消える。
  test("still waits for another run, and tells the error once, when the row of the latest run is invalid", () => {
    const errors: unknown[] = [];

    const wait = waitOf({
      review: "reported",
      latestRereviewError: error,
      rereviewStates: [{ kind: "invalid", error }, { kind: "pending" }],
      onError: (each) => errors.push(each),
    });

    expect(wait?.reason).toBe("rereview_undecided");
    expect(errors).toEqual([error]);
  });

  test("tells the error once, also when the fix of the findings is what it waits for", () => {
    const errors: unknown[] = [];

    const wait = waitOf({
      review: "reported",
      latestRereviewError: error,
      rereviewStates: [{ kind: "invalid", error }],
      findingFixWait: "fix_queued",
      onError: (each) => errors.push(each),
    });

    expect(wait?.reason).toBe("fix_queued");
    expect(errors).toEqual([error]);
  });
});

describe("factoryWaitOf with a re-review record that cannot be read", () => {
  const error = new Error("Invalid fix re-review row");

  // 先に決まった待ちがあれば、前の実行の行は読まない。
  test.each<[string, Options, FactoryWait["reason"]]>([
    ["the review runs", { review: "running" }, "reviewing"],
    [
      "the fix of the findings is queued",
      { review: "reported", findingFixWait: "fix_queued" },
      "fix_queued",
    ],
  ])(
    "does not look at the row of an earlier run while %s",
    (_case, options, reason) => {
      const errors: unknown[] = [];

      const wait = setUp({
        ...options,
        rereviewStates: [{ kind: "invalid", error }],
        onError: (each) => errors.push(each),
      }).factoryWaitOf(ITEM, () => [ORIGIN_RUN]);

      expect(wait?.reason).toBe(reason);
      expect(errors).toEqual([]);
    },
  );

  test.each<[string, Options]>([
    ["the records cannot be read", { rereviewError: error }],
    [
      "one row is invalid",
      { rereviewStates: [{ kind: "invalid", error }, { kind: "pending" }] },
    ],
    [
      "the row of the latest run is invalid",
      { latestRereviewError: error, findingFixWait: "fix_running" },
    ],
  ])(
    "keeps the item in the turn of the person, also with a queued change request, when %s",
    (_case, options) => {
      const errors: unknown[] = [];

      const wait = setUp({
        ...options,
        review: "reported",
        request: "screen",
        onError: (each) => errors.push(each),
      }).factoryWaitOf(ITEM, () => [ORIGIN_RUN]);

      expect(wait).toBeNull();
      expect(errors).toEqual([error]);
    },
  );
});

describe("requestWaitOf", () => {
  function requestWaitOf(
    kind: ChangeRequestEntryKind,
    options: Options,
    origin: Run | undefined = ORIGIN_RUN,
  ) {
    return setUp(options).requestWaitOf(requestOf(kind), origin);
  }

  test.each<ChangeRequestEntryKind>([
    "screen",
    "issue_comment",
    "auto_conflict",
    "review_finding",
  ])("tells nothing for a request that only waits for a slot (%s)", (kind) => {
    expect(requestWaitOf(kind, {})).toBeNull();
  });

  test.each<
    [string, ChangeRequestEntryKind, Options, string, "person" | "factory"]
  >([
    [
      "the repository cannot be used",
      "screen",
      { denied: "archived" },
      "repository_unavailable",
      "person",
    ],
    [
      "the auto run is off",
      "issue_comment",
      { autoRun: false },
      "auto_run_off",
      "person",
    ],
    [
      "the usage is high",
      "issue_comment",
      { usage: "usage_threshold" },
      "usage_threshold",
      "factory",
    ],
    [
      "the usage limit is reached",
      "screen",
      { usage: "usage_limited", autoRun: false },
      "usage_limited",
      "factory",
    ],
    [
      "the fix of the findings is off",
      "review_finding",
      { findingFix: false },
      "finding_off",
      "person",
    ],
    [
      "the review of pull requests is off",
      "review_finding",
      { reviewOn: false },
      "finding_review_off",
      "person",
    ],
    [
      "the label is gone",
      "review_finding",
      { label: "gone" },
      "finding_label_gone",
      "person",
    ],
    [
      "the fix of the findings is off, before the review of pull requests and the label",
      "review_finding",
      { findingFix: false, reviewOn: false, label: "gone" },
      "finding_off",
      "person",
    ],
    [
      "the label is not checked yet",
      "review_finding",
      { label: "unread" },
      "finding_label_unverified",
      "factory",
    ],
    [
      "the findings of the review are undecided",
      "auto_conflict",
      { reviewHeld: true },
      "review_undecided",
      "factory",
    ],
    [
      "another run uses the repository",
      "screen",
      { itemWait: "repository_busy" },
      "repository_busy",
      "factory",
    ],
    [
      "another run works on the pull request",
      "screen",
      { itemWait: "pull_request_busy" },
      "pull_request_busy",
      "factory",
    ],
    [
      "a person has to act, before the wait for another run",
      "issue_comment",
      { autoRun: false, itemWait: "repository_busy" },
      "auto_run_off",
      "person",
    ],
  ])(
    "tells that a request does not start because %s",
    (_case, kind, options, cause, actor) => {
      expect<unknown>(requestWaitOf(kind, options)).toEqual({ cause, actor });
    },
  );

  test.each<[string, ChangeRequestEntryKind, Options, string]>([
    ["the start of new work is on hold", "screen", { held: true }, "held"],
    [
      "an automatic update waits, also for a request of a person",
      "screen",
      { updatePending: true, autoRun: false },
      "update_pending",
    ],
    [
      "an automatic update waits, before the check of the label",
      "review_finding",
      { updatePending: true, label: "unread" },
      "update_pending",
    ],
    [
      "the start of new work is on hold, before the undecided findings",
      "auto_conflict",
      { held: true, reviewHeld: true },
      "held",
    ],
    [
      "an automatic update waits, before another run on the repository",
      "screen",
      { updatePending: true, itemWait: "repository_busy" },
      "update_pending",
    ],
    [
      "the usage limit is reached, before the hold and the update",
      "screen",
      { usage: "usage_limited", held: true, updatePending: true },
      "usage_limited",
    ],
    [
      "a person turns the fix of the findings on, before the auto run",
      "review_finding",
      { findingFix: false, autoRun: false, held: true },
      "finding_off",
    ],
    [
      "a person turns the auto run on, before the hold",
      "issue_comment",
      { autoRun: false, held: true },
      "auto_run_off",
    ],
  ])("tells that %s", (_case, kind, options, cause) => {
    expect<unknown>(requestWaitOf(kind, options)?.cause).toBe(cause);
  });

  test("tells nothing while all slots are taken", () => {
    expect(requestWaitOf("screen", { busy: true })).toBeNull();
  });

  test("does not stop a request that a person typed for the switches, the usage and the auto run", () => {
    expect(
      requestWaitOf("screen", {
        autoRun: false,
        findingFix: false,
        usage: "usage_threshold",
        reviewHeld: true,
      }),
    ).toBeNull();
  });

  test("does not hold the resolution of an older pull request for the review", () => {
    const newer = { ...ORIGIN_RUN, id: "run-2" };

    expect(
      requestWaitOf("auto_conflict", { reviewHeld: true }, newer),
    ).toBeNull();
  });
});

describe("askedWaitOf", () => {
  const askedWaitOf = (options: Options) =>
    setUp(options).askedWaitOf("item-1", ORIGIN_RUN);

  test("tells nothing when the request only waits for a slot", () => {
    expect(askedWaitOf({})).toBeNull();
  });

  test("does not tell what does not stop a request of a person", () => {
    expect(
      askedWaitOf({
        autoRun: false,
        usage: "usage_threshold",
        reviewHeld: true,
      }),
    ).toBeNull();
  });

  test("tells no overlap for an item without a run", () => {
    expect(
      setUp({ overlap: "repository_busy" }).askedWaitOf("item-1", undefined),
    ).toBeNull();
  });

  // 重なりの例は、タスクに印がない。指摘の扱いを待つ依頼には、印が付かないため。
  test.each<[string, Options, string, "person" | "factory"]>([
    [
      "the repository cannot be used, before the usage limit",
      { denied: "archived", usage: "usage_limited" },
      "repository_unavailable",
      "person",
    ],
    [
      "the usage limit is reached",
      { usage: "usage_limited", autoRun: false },
      "usage_limited",
      "factory",
    ],
    [
      "another run uses the repository, while the findings are undecided",
      { reviewHeld: true, overlap: "repository_busy" },
      "repository_busy",
      "factory",
    ],
    [
      "another run works on the pull request, while the findings are undecided",
      { reviewHeld: true, overlap: "pull_request_busy" },
      "pull_request_busy",
      "factory",
    ],
    [
      "the start of new work is on hold",
      { held: true, autoRun: false },
      "held",
      "factory",
    ],
    [
      "the usage limit is reached, before the hold",
      { held: true, usage: "usage_limited" },
      "usage_limited",
      "factory",
    ],
    [
      "the start of new work is on hold, before another run on the repository",
      { held: true, overlap: "repository_busy" },
      "held",
      "factory",
    ],
    [
      "an automatic update waits, before another run on the repository",
      { updatePending: true, busy: true, overlap: "repository_busy" },
      "update_pending",
      "factory",
    ],
    [
      "the start of new work is on hold, before another run on the pull request",
      { held: true, overlap: "pull_request_busy" },
      "held",
      "factory",
    ],
  ])("tells that %s", (_case, options, cause, actor) => {
    expect<unknown>(askedWaitOf(options)).toEqual({ cause, actor });
  });
});

describe("a failed CI", () => {
  const PERSON = { state: "gave_up", reason: "cause_undecided" } as const;
  const FACTORY = { state: "detected", reason: null } as const;

  test("is what the person looks at when the factory gave it up", () => {
    expect(waitOf({ ciFailure: PERSON })?.reason).toBe("ci_failed");
  });

  test("is what the factory looks into before it is given up", () => {
    expect(waitOf({ ciFailure: FACTORY })?.reason).toBe("ci_repairing");
    expect(
      setUp({ ciFailure: FACTORY }).factoryWaitOf(ITEM, () => [ORIGIN_RUN])
        ?.reason,
    ).toBe("ci_repairing");
  });

  test("is what the factory waits for while the CI is rerun", () => {
    expect(
      waitOf({ ciFailure: { state: "rerun", reason: null } }),
    ).toMatchObject({ reason: "ci_repairing", actor: "factory" });
  });

  test("is what the factory waits for while the CI runs again after it was given up", () => {
    const ciFailure = { ...PERSON, ciRunning: true };

    expect(waitOf({ ciFailure })).toMatchObject({
      reason: "ci_repairing",
      actor: "factory",
    });
    expect(
      setUp({ ciFailure }).factoryWaitOf(ITEM, () => [ORIGIN_RUN])?.reason,
    ).toBe("ci_repairing");
  });

  test("leaves the pull request to the person when it was given up", () => {
    expect(
      setUp({ ciFailure: PERSON }).factoryWaitOf(ITEM, () => [ORIGIN_RUN]),
    ).toBeNull();
  });
});

describe("reviewWaitOf", () => {
  test("tells only the review, not the change request or the failed CI", () => {
    const options = {
      request: "screen",
      ciFailure: { state: "detected", reason: null },
    } as const satisfies Options;

    expect(setUp(options).reviewWaitOf(ITEM, ORIGIN_RUN)).toBeNull();
    expect(
      setUp({ ...options, review: "todo" }).reviewWaitOf(ITEM, ORIGIN_RUN)
        ?.reason,
    ).toBe("review_queued");
  });

  test("throws when a row cannot be read, so that nobody takes it for settled", () => {
    const waits = setUp({ review: "reported", unreadable: true });

    expect(() => waits.reviewWaitOf(ITEM, ORIGIN_RUN)).toThrow("invalid row");
  });
});
