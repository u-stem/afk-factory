import { describe, expect, test } from "bun:test";

import { createListRuns, type ListedRun } from "@/server/application/list-runs";
import type { FixRereviewState } from "@/server/application/ports/fix-rereview-store";
import type { RecordedPost } from "@/server/application/ports/reply-post-store";
import type {
  PostableReview,
  ReviewPostView,
} from "@/server/application/ports/review-post-store";
import type { Run } from "@/server/application/ports/run-repository";
import type {
  ChangeRequest,
  NoCommitEnding,
} from "@/server/domain/change-request";
import type { RunDesign } from "@/server/domain/design";
import type { FinishedDesignRefutation } from "@/server/domain/design-refutation";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { FixRereviewWaitReason } from "@/server/domain/finding-fix-rereview";
import type { ReplyPost, ThreadResolve } from "@/server/domain/github-reply";
import type { InputRequest } from "@/server/domain/input-request";
import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import type { PrePrReview } from "@/server/domain/pre-pr-review";
import type {
  FinishedPrePrReviewFix,
  PrePrReviewFix,
} from "@/server/domain/pre-pr-review-fix";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { RunRecording } from "@/server/domain/recording";
import type { RunRequirements } from "@/server/domain/requirements";
import { REVIEW_DRAFT_WATCH_MS } from "@/server/domain/review-post";
import type { StopResumeState } from "@/server/domain/run";
import type { RunLaunch } from "@/server/domain/run-launch";
import type { RunScreenshots } from "@/server/domain/screenshots";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-03T09:00:00.000Z");

const RUN: Run = {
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

const NO_REVISIONS = { listByWorkItem: () => new Map() };
const NO_REDOS = {
  listByWorkItem: () => new Map(),
  listInFlow: () => [],
};

const NO_REQUIREMENTS = {
  listByWorkItem: () => new Map(),
  findByRun: () => undefined,
  findLatestOfFlow: () => undefined,
};

const NO_REFUTATIONS = { listByWorkItem: () => new Map() };
const NO_DESIGNS = {
  listByWorkItem: () => new Map(),
  findByRun: () => undefined,
  findLatestOfFlow: () => undefined,
};

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "todo",
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

// 修正の実行を始めた依頼。
const REQUEST: ChangeRequest = {
  id: "request-1",
  workItemId: "item-1",
  originRunId: "run-0",
  entries: [
    {
      id: "entry-1",
      kind: "screen",
      github: null,
      body: "Rename the helper.",
      reply: null,
    },
  ],
  requestedAt: NOW,
  runId: "run-1",
  withdrawnAt: null,
};

const POSTED: ReplyPost = {
  state: "posted",
  reason: null,
  attempts: 1,
  url: "https://github.com/acme/web/pull/7#discussion_r1",
  updatedAt: NOW,
};

// タスクの止まり。`runId` の実行が止まった、人の答えを待つ止まりである。
const STOP: InputRequest = {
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
};

const RECORDING_BASE = {
  runId: RUN.id,
  headSha: "c".repeat(40),
  createdAt: new Date("2026-12-04T01:00:00.000Z"),
};

function listRuns(
  closed: readonly string[] = [],
  requests: readonly ChangeRequest[] = [],
  endings: ReadonlyMap<string, NoCommitEnding> = new Map(),
  recorded: readonly RecordedPost[] = [],
  stops: readonly InputRequest[] = [],
  reviewViews: ReadonlyMap<string, ReviewPostView> = new Map(),
  settings: Partial<FactorySettings> = {},
  fixRereviews: ReadonlyMap<string, FixRereviewState> = new Map(),
  waits: ReadonlyMap<string, FixRereviewWaitReason> = new Map(),
  item: WorkItem = ITEM,
  runs: readonly Run[] = [RUN],
  candidate?: PostableReview,
  threadResolves: ReadonlyMap<string, readonly ThreadResolve[]> = new Map(),
  stopResumeStates: ReadonlyMap<string, StopResumeState> = new Map(),
  recordings: ReadonlyMap<string, RunRecording> = new Map(),
  screenshots?: RunScreenshots,
) {
  return createListRuns({
    runs: {
      listByWorkItem: (workItemId) => (workItemId === "item-1" ? runs : []),
      closedPullRequestRunIds: () => new Set(closed),
      noCommitEndings: () => endings,
    },
    changeRequests: { listStartedByWorkItem: () => requests },
    posts: { listByWorkItem: () => recorded },
    reviewPosts: {
      listByWorkItem: () => reviewViews,
      findRequestable: () => candidate,
    },
    handoffs: { listByWorkItem: () => new Map() },
    prePrReviews: {
      listByWorkItem: () => new Map(),
      listFixesByWorkItem: () => new Map(),
    },
    runLaunches: { listByWorkItem: () => new Map() },
    runRecordings: { listByWorkItem: () => recordings },
    runScreenshots: {
      findByRun: (runId) =>
        screenshots?.runId === runId ? screenshots : undefined,
    },
    runRequirements: NO_REQUIREMENTS,
    requirementsRedos: NO_REDOS,
    runDesigns: NO_DESIGNS,
    designRefutations: NO_REFUTATIONS,
    designRedos: NO_REDOS,
    mockupRevisions: NO_REVISIONS,
    fixRereviews: { listByWorkItem: () => fixRereviews },
    threadResolves: { listByWorkItem: () => threadResolves },
    findingFixes: { findingsOf: () => [] },
    fixRereviewWaits: { reasonOf: (id) => waits.get(id) },
    settings: { get: () => ({ ...DEFAULT_FACTORY_SETTINGS, ...settings }) },
    inputRequests: { listByWorkItem: () => stops },
    workItems: { findById: (id) => (id === "item-1" ? item : undefined) },
    stopResumes: () => stopResumeStates,
    clock: { now: () => NOW },
  });
}

describe("createListRuns and the findings that were handed off", () => {
  function listWith(outcome: "handed_off" | "limit_reached" | null) {
    return createListRuns({
      runs: {
        listByWorkItem: () => [RUN],
        closedPullRequestRunIds: () => new Set(),
        noCommitEndings: () => new Map(),
      },
      changeRequests: { listStartedByWorkItem: () => [] },
      posts: { listByWorkItem: () => [] },
      reviewPosts: {
        listByWorkItem: () => new Map(),
        findRequestable: () => undefined,
      },
      handoffs: {
        listByWorkItem: () =>
          outcome === null
            ? new Map()
            : new Map([[RUN.id, { outcome, findingCount: 1, decidedAt: NOW }]]),
      },
      prePrReviews: {
        listByWorkItem: () => new Map(),
        listFixesByWorkItem: () => new Map(),
      },
      runLaunches: { listByWorkItem: () => new Map() },
      runRecordings: { listByWorkItem: () => new Map() },
      runScreenshots: { findByRun: () => undefined },
      runRequirements: NO_REQUIREMENTS,
      requirementsRedos: NO_REDOS,
      runDesigns: NO_DESIGNS,
      designRefutations: NO_REFUTATIONS,
      designRedos: NO_REDOS,
      mockupRevisions: NO_REVISIONS,
      fixRereviews: { listByWorkItem: () => new Map() },
      threadResolves: { listByWorkItem: () => new Map() },
      findingFixes: {
        findingsOf: (runId) =>
          runId === RUN.id
            ? [{ index: 0, status: "declined", reply: "Not needed." }]
            : [],
      },
      fixRereviewWaits: { reasonOf: () => undefined },
      settings: { get: () => DEFAULT_FACTORY_SETTINGS },
      inputRequests: { listByWorkItem: () => [] },
      workItems: { findById: () => ITEM },
      stopResumes: () => new Map(),
      clock: { now: () => NOW },
    });
  }

  test("adds the state of each finding to a run that handed them off", () => {
    expect(listWith("handed_off")("item-1")?.[0]?.findingFixes).toEqual([
      { index: 0, status: "declined", reply: "Not needed." },
    ]);
  });

  test("adds no state to a run whose hand-off was refused", () => {
    expect(listWith("limit_reached")("item-1")?.[0]?.findingFixes).toEqual([]);
  });

  test("adds no state to a run that was not decided", () => {
    expect(listWith(null)("item-1")?.[0]?.findingFixes).toEqual([]);
  });
});

describe("createListRuns and the re-review after a fix", () => {
  function rereviewOf(
    state: FixRereviewState | undefined,
    settings: Partial<FactorySettings> = {},
    waiting?: FixRereviewWaitReason,
  ) {
    return listRuns(
      [],
      [],
      new Map(),
      [],
      [],
      new Map(),
      settings,
      state === undefined ? new Map() : new Map([["run-1", state]]),
      waiting === undefined ? new Map() : new Map([["run-1", waiting]]),
    )("item-1")?.map((run) => run.fixRereview);
  }

  test("gives nothing to a run without a state", () => {
    expect(rereviewOf(undefined)).toEqual([null]);
  });

  test("says that the re-review waits, while the pull request review is on", () => {
    expect(
      rereviewOf({ kind: "pending" }, { pullRequestReview: true }),
    ).toEqual([{ kind: "pending", reviewOn: true, waiting: null }]);
  });

  test("says that the re-review waits, while the pull request review is off", () => {
    expect(
      rereviewOf({ kind: "pending" }, { pullRequestReview: false }),
    ).toEqual([{ kind: "pending", reviewOn: false, waiting: null }]);
  });

  test("says why the re-review waits when the reason is known", () => {
    expect(
      rereviewOf(
        { kind: "pending" },
        { pullRequestReview: true },
        "label_unverified",
      ),
    ).toEqual([
      { kind: "pending", reviewOn: true, waiting: "label_unverified" },
    ]);
  });

  test("throws for an invalid row", () => {
    const error = new Error("Invalid fix re-review row");

    expect(() => rereviewOf({ kind: "invalid", error })).toThrow(error);
  });

  test("gives no reason to what was decided even if one is left", () => {
    expect(
      rereviewOf(
        { kind: "decided", outcome: "started" },
        {},
        "state_unreadable",
      ),
    ).toEqual([{ kind: "decided", outcome: "started" }]);
  });

  test("gives what was decided as it is", () => {
    expect(rereviewOf({ kind: "decided", outcome: "started" })).toEqual([
      { kind: "decided", outcome: "started" },
    ]);
  });
});

describe("createListRuns and the requirements", () => {
  const AT = new Date("2026-12-06T09:00:00.000Z");
  const GATE: Run = {
    ...RUN,
    id: "run-2",
    result: "paused",
    pauseReason: "requirements_review",
    pattern: "requirements_first",
    continuesRunId: "run-1",
  };
  const FIRST: Run = { ...RUN, id: "run-1", result: "canceled" };
  const REQUIREMENTS: RunRequirements = {
    runId: "run-2",
    summary: "Readers can search the posts by title",
    acceptanceCriteria: ["Typing narrows the list to matching titles"],
    constraints: [],
    outOfScope: [],
    openQuestions: [],
    digest: "f".repeat(64),
    costUsd: 0.5,
    activeMs: 4000,
    approvedAt: null,
    approvedDigest: null,
    approvedEntry: null,
    createdAt: NOW,
  };
  const REDO = {
    runId: "run-2",
    previousRunId: "run-1",
    note: "Include the empty state",
    entry: null,
    createdAt: AT,
  };

  function listed(
    options: {
      redone?: number;
      recorded?: boolean;
      approved?: boolean;
      resumeRequested?: boolean;
    } = {},
  ) {
    const recordedOf = (): ReadonlyMap<string, RunRequirements> =>
      options.recorded === false
        ? new Map()
        : new Map([
            [
              "run-2",
              options.approved === true
                ? {
                    ...REQUIREMENTS,
                    approvedAt: AT,
                    approvedDigest: REQUIREMENTS.digest,
                    approvedEntry: null,
                  }
                : REQUIREMENTS,
            ],
          ]);
    return createListRuns({
      runs: {
        listByWorkItem: () => [
          options.resumeRequested === true
            ? { ...GATE, resumeRequestedAt: AT }
            : GATE,
          FIRST,
        ],
        closedPullRequestRunIds: () => new Set(),
        noCommitEndings: () => new Map(),
      },
      changeRequests: { listStartedByWorkItem: () => [] },
      posts: { listByWorkItem: () => [] },
      reviewPosts: {
        listByWorkItem: () => new Map(),
        findRequestable: () => undefined,
      },
      handoffs: { listByWorkItem: () => new Map() },
      prePrReviews: {
        listByWorkItem: () => new Map(),
        listFixesByWorkItem: () => new Map(),
      },
      runLaunches: { listByWorkItem: () => new Map() },
      runRecordings: { listByWorkItem: () => new Map() },
      runScreenshots: { findByRun: () => undefined },
      runRequirements: {
        ...NO_REQUIREMENTS,
        listByWorkItem: () => recordedOf(),
        findByRun: (runId) => recordedOf().get(runId),
      },
      requirementsRedos: {
        listByWorkItem: () => new Map([["run-2", REDO]]),
        // 流れは、作業のフォルダを持つ実行 run-1 のものだけを数える。
        listInFlow: (ownerRunId) =>
          ownerRunId === "run-1"
            ? Array.from({ length: options.redone ?? 1 }, () => ({
                ...REDO,
                attempt: 2,
              }))
            : [],
      },
      runDesigns: NO_DESIGNS,
      designRefutations: NO_REFUTATIONS,
      designRedos: NO_REDOS,
      mockupRevisions: NO_REVISIONS,
      fixRereviews: { listByWorkItem: () => new Map() },
      threadResolves: { listByWorkItem: () => new Map() },
      findingFixes: { findingsOf: () => [] },
      fixRereviewWaits: { reasonOf: () => undefined },
      settings: { get: () => DEFAULT_FACTORY_SETTINGS },
      inputRequests: { listByWorkItem: () => [] },
      workItems: { findById: () => ITEM },
      stopResumes: () => new Map(),
      clock: { now: () => NOW },
    })("item-1");
  }

  test("adds the requirements of a run to that run and leaves the others without", () => {
    expect(listed()?.map((run) => run.requirements)).toEqual([
      REQUIREMENTS,
      null,
    ]);
  });

  test("adds the note of the person to the run that redoes the requirements", () => {
    expect(listed()?.map((run) => run.requirementsRedo)).toEqual([
      { note: "Include the empty state", entry: null },
      null,
    ]);
  });

  test("marks the run that ended because of the redo", () => {
    expect(listed()?.map((run) => run.requirementsRedone)).toEqual([
      false,
      true,
    ]);
  });

  test("tells that another redo is possible below the limit", () => {
    expect(
      listed({ redone: 1 })?.map((run) => run.requirementsRedoable),
    ).toEqual([true, false]);
  });

  test("tells that no redo is possible at the limit", () => {
    expect(
      listed({ redone: 2 })?.map((run) => run.requirementsRedoable),
    ).toEqual([false, false]);
  });

  test("does not offer a redo for requirements that a person approved", () => {
    expect(
      listed({ approved: true })?.map((run) => run.requirementsRedoable),
    ).toEqual([false, false]);
  });

  test("does not offer a redo for a run that already asks to resume", () => {
    expect(
      listed({ resumeRequested: true })?.map((run) => run.requirementsRedoable),
    ).toEqual([false, false]);
  });

  test("does not offer a redo for a run without requirements", () => {
    expect(
      listed({ recorded: false })?.map((run) => run.requirementsRedoable),
    ).toEqual([false, false]);
  });

  test("does not offer the redo of the design at the gate of the requirements", () => {
    expect(listed()?.map((run) => run.designRedoable)).toEqual([false, false]);
  });
});

describe("createListRuns", () => {
  test("returns the runs of the work item", () => {
    expect(listRuns()("item-1")).toEqual([
      {
        ...RUN,
        prClosed: false,
        stopResume: "none",
        noCommitEnding: null,
        changeRequest: null,
        inputRequest: null,
        continuesInputRequest: null,
        reviewPost: null,
        handoff: null,
        findingFixes: [],
        fixRereview: null,
        prePrReviews: [],
        claudeCodeVersions: [],
        models: [],
        modelMismatch: false,
        efforts: [],
        costBreakdown: null,
        requirements: null,
        requirementsRedo: null,
        requirementsRedone: false,
        requirementsRedoable: false,
        requirementsRedoDigestAtDesign: null,
        design: null,
        designRefutation: null,
        designRedo: null,
        designRedone: false,
        designRedoable: false,
        mockupRevisions: [],
        mockupRedoable: false,
        screenRecording: null,
        screenshots: null,
      },
    ]);
  });

  test.each<[string, RunRecording | undefined, ListedRun["screenRecording"]]>([
    ["no record", undefined, null],
    ["a record in progress", { ...RECORDING_BASE, state: "started" }, null],
    [
      "a video",
      {
        ...RECORDING_BASE,
        state: "finished",
        outcome: "recorded",
        reason: null,
      },
      { headSha: RECORDING_BASE.headSha, outcome: "recorded", reason: null },
    ],
    [
      "a reason for no video",
      {
        ...RECORDING_BASE,
        state: "finished",
        needsRestore: true,
        outcome: "not_recorded",
        reason: "timed_out",
      },
      {
        headSha: RECORDING_BASE.headSha,
        outcome: "not_recorded",
        reason: "timed_out",
      },
    ],
  ])(
    "gives only the finished screen recording to its run (%s)",
    (_case, recording, expected) => {
      const runs = listRuns(
        [],
        [],
        new Map(),
        [],
        [],
        new Map(),
        {},
        new Map(),
        new Map(),
        ITEM,
        [RUN],
        undefined,
        new Map(),
        new Map(),
        recording === undefined ? new Map() : new Map([[RUN.id, recording]]),
      )("item-1");

      expect(runs?.map((run) => run.screenRecording)).toEqual([expected]);
    },
  );

  const SCREENSHOTS = {
    runId: RUN.id,
    headSha: "a".repeat(40),
    mockupRunId: RUN.id,
    mockupApproved: true,
    createdAt: RUN.startedAt,
    state: "finished",
  } as const;
  const LISTED_SCREENSHOTS = {
    headSha: "a".repeat(40),
    mockupApproved: true,
    mockupOfParent: false,
  };
  const SCREENS = [{ name: "設定", wide: true, narrow: false }];

  test.each<[string, RunScreenshots | undefined, ListedRun["screenshots"]]>([
    ["no record", undefined, null],
    ["a record in progress", { ...SCREENSHOTS, state: "started" }, null],
    [
      "all the images",
      { ...SCREENSHOTS, outcome: "captured", reason: null, screens: SCREENS },
      {
        ...LISTED_SCREENSHOTS,
        outcome: "captured",
        reason: null,
        screens: SCREENS,
      },
    ],
    [
      "some of the images next to a mockup that nobody approved",
      {
        ...SCREENSHOTS,
        mockupApproved: false,
        needsRestore: true,
        outcome: "partial",
        reason: "missing_images",
        screens: SCREENS,
      },
      {
        ...LISTED_SCREENSHOTS,
        mockupApproved: false,
        outcome: "partial",
        reason: "missing_images",
        screens: SCREENS,
      },
    ],
    [
      "a reason for no images",
      {
        ...SCREENSHOTS,
        outcome: "not_captured",
        reason: "timed_out",
        screens: null,
      },
      {
        ...LISTED_SCREENSHOTS,
        outcome: "not_captured",
        reason: "timed_out",
        screens: null,
      },
    ],
    [
      // 親を完全に消すと、見本を書いた実行は、もうどこにもない。
      "images next to the mockup of a run that this item does not have",
      {
        ...SCREENSHOTS,
        mockupRunId: "run-of-the-parent",
        outcome: "captured",
        reason: null,
        screens: SCREENS,
      },
      {
        ...LISTED_SCREENSHOTS,
        mockupOfParent: true,
        outcome: "captured",
        reason: null,
        screens: SCREENS,
      },
    ],
  ])(
    "gives only the finished screenshots to their run (%s)",
    (_case, screenshots, expected) => {
      const runs = listRuns(
        [],
        [],
        new Map(),
        [],
        [],
        new Map(),
        {},
        new Map(),
        new Map(),
        ITEM,
        [RUN],
        undefined,
        new Map(),
        new Map(),
        new Map(),
        screenshots,
      )("item-1");

      expect(runs?.map((run) => run.screenshots)).toEqual([expected]);
    },
  );

  test("returns an empty list for a work item without runs", () => {
    const list = createListRuns({
      runs: {
        listByWorkItem: () => [],
        closedPullRequestRunIds: () => new Set(),
        noCommitEndings: () => new Map(),
      },
      changeRequests: { listStartedByWorkItem: () => [] },
      posts: { listByWorkItem: () => [] },
      reviewPosts: {
        listByWorkItem: () => new Map(),
        findRequestable: () => undefined,
      },
      handoffs: { listByWorkItem: () => new Map() },
      prePrReviews: {
        listByWorkItem: () => new Map(),
        listFixesByWorkItem: () => new Map(),
      },
      runLaunches: { listByWorkItem: () => new Map() },
      runRecordings: { listByWorkItem: () => new Map() },
      runScreenshots: { findByRun: () => undefined },
      runRequirements: NO_REQUIREMENTS,
      requirementsRedos: NO_REDOS,
      runDesigns: NO_DESIGNS,
      designRefutations: NO_REFUTATIONS,
      designRedos: NO_REDOS,
      mockupRevisions: NO_REVISIONS,
      fixRereviews: { listByWorkItem: () => new Map() },
      threadResolves: { listByWorkItem: () => new Map() },
      findingFixes: { findingsOf: () => [] },
      fixRereviewWaits: { reasonOf: () => undefined },
      settings: { get: () => DEFAULT_FACTORY_SETTINGS },
      inputRequests: { listByWorkItem: () => [] },
      workItems: { findById: () => ITEM },
      stopResumes: () => new Map(),
      clock: { now: () => NOW },
    });

    expect(list("item-1")).toEqual([]);
  });

  test.each<StopResumeState>(["will_resume", "gave_up"])(
    "says what the factory does with a run that stopped with it (%s)",
    (state) => {
      expect(
        listRuns(
          [],
          [],
          new Map(),
          [],
          [],
          new Map(),
          {},
          new Map(),
          new Map(),
          ITEM,
          [RUN],
          undefined,
          new Map(),
          new Map([[RUN.id, state]]),
        )("item-1")?.map((run) => run.stopResume),
      ).toEqual([state]);
    },
  );

  test("says none for the other runs", () => {
    expect(listRuns()("item-1")?.map((run) => run.stopResume)).toEqual([
      "none",
    ]);
  });

  test("returns undefined for a work item that is missing or deleted", () => {
    expect(listRuns()("item-2")).toBeUndefined();
  });

  test("says which runs had their pull request closed", () => {
    expect(listRuns(["run-1"])("item-1")?.map((run) => run.prClosed)).toEqual([
      true,
    ]);
  });

  test("says how a run ended without a commit", () => {
    expect(
      listRuns(
        [],
        [],
        new Map([["run-1", "request_answered"]]),
      )("item-1")?.map((run) => run.noCommitEnding),
    ).toEqual(["request_answered"]);
  });

  test("adds the request that started a revision run", () => {
    expect(
      listRuns([], [REQUEST])("item-1")?.map((run) => run.changeRequest),
    ).toEqual([
      {
        entries: REQUEST.entries,
        requestedAt: NOW,
        findingStatuses: new Map(),
        posts: new Map(),
        resolves: new Map(),
        notice: null,
      },
    ]);
  });

  describe("the outcome of a finding that the request carried", () => {
    const CARRIED: ChangeRequest = {
      ...REQUEST,
      entries: [
        {
          id: "entry-1",
          kind: "review_finding",
          github: null,
          finding: {
            reviewRunId: "run-review",
            index: 0,
            reviewedHeadSha: "a".repeat(40),
            label: "nits",
            depth: null,
            path: "src/a.ts",
            line: 12,
            title: "Reads twice",
          },
          body: "",
          reply: { kind: "fix", body: "Read once.", repliedAt: NOW },
        },
      ],
    };

    function statusOf(
      run: Partial<Run>,
      endings: ReadonlyMap<string, NoCommitEnding> = new Map(),
    ) {
      return listRuns(
        [],
        [CARRIED],
        endings,
        [],
        [],
        new Map(),
        {},
        new Map(),
        new Map(),
        ITEM,
        [{ ...RUN, ...run }],
      )("item-1")?.map((listed) =>
        listed.changeRequest?.findingStatuses.get("entry-1"),
      );
    }

    test("is fixed when the run answered so and added a commit", () => {
      expect(statusOf({ result: "succeeded" })).toEqual(["fixed"]);
    });

    test("is not told when the run said fixed but added no commit", () => {
      expect(
        statusOf(
          { result: "succeeded" },
          new Map([["run-1", "request_answered"]]),
        ),
      ).toEqual([undefined]);
    });

    test("is being fixed while the run goes on", () => {
      expect(statusOf({ result: "running" })).toEqual(["fixing"]);
    });

    test("is failed when the run failed", () => {
      expect(statusOf({ result: "failed" })).toEqual(["failed"]);
    });
  });

  test("adds the post record of each entry of the request", () => {
    const recorded: RecordedPost[] = [
      {
        requestId: "request-1",
        entryId: "entry-1",
        post: POSTED,
        resolve: null,
      },
      {
        requestId: "request-9",
        entryId: "entry-1",
        post: { ...POSTED, state: "held" },
        resolve: null,
      },
    ];

    expect(
      listRuns(
        [],
        [REQUEST],
        new Map(),
        recorded,
      )("item-1")?.map((run) => run.changeRequest?.posts.get("entry-1")?.state),
    ).toEqual(["posted"]);
  });

  test("adds the resolve record of each entry that has one", () => {
    const resolve = {
      state: "resolved" as const,
      reason: null,
      attempts: 0,
      updatedAt: NOW,
    };
    const recorded: RecordedPost[] = [
      { requestId: "request-1", entryId: "entry-1", post: POSTED, resolve },
      {
        requestId: "request-1",
        entryId: "entry-2",
        post: POSTED,
        resolve: null,
      },
      { requestId: "request-1", entryId: null, post: POSTED, resolve: null },
      { requestId: "request-9", entryId: "entry-3", post: POSTED, resolve },
    ];

    expect(
      listRuns(
        [],
        [REQUEST],
        new Map(),
        recorded,
      )("item-1")?.map((run) => [
        ...(run.changeRequest?.resolves.keys() ?? []),
      ]),
    ).toEqual([["entry-1"]]);
  });

  test("adds the post record of the notice of the request", () => {
    const recorded: RecordedPost[] = [
      { requestId: "request-1", entryId: null, post: POSTED, resolve: null },
    ];

    expect(
      listRuns(
        [],
        [REQUEST],
        new Map(),
        recorded,
      )("item-1")?.map((run) => run.changeRequest?.notice),
    ).toEqual([POSTED]);
  });

  test("does not take the notice of another request", () => {
    const recorded: RecordedPost[] = [
      { requestId: "request-9", entryId: null, post: POSTED, resolve: null },
    ];

    expect(
      listRuns(
        [],
        [REQUEST],
        new Map(),
        recorded,
      )("item-1")?.map((run) => run.changeRequest?.notice),
    ).toEqual([null]);
  });

  test("leaves the request empty on a run that no request started", () => {
    const other: ChangeRequest = { ...REQUEST, runId: "run-9" };

    expect(
      listRuns([], [other])("item-1")?.map((run) => run.changeRequest),
    ).toEqual([null]);
  });

  test("ignores a request without a run", () => {
    const queued: ChangeRequest = { ...REQUEST, runId: null };

    expect(
      listRuns([], [queued])("item-1")?.map((run) => run.changeRequest),
    ).toEqual([null]);
  });

  test.each([
    ["waits for a person", {}, "unanswered"],
    ["was answered", { answeredAt: NOW }, "queued"],
    [
      "was continued",
      { answeredAt: NOW, answeredEntry: null, continuationRunId: "run-2" },
      "continued",
    ],
    ["was closed by a retry", { closedAt: NOW }, "closed"],
  ] as const)(
    "gives the stop that the run stopped at, as one that %s",
    (_case, changes, state) => {
      const stop: InputRequest = { ...STOP, ...changes };

      expect(
        listRuns(
          [],
          [],
          new Map(),
          [],
          [stop],
        )("item-1")?.map((run) => run.inputRequest),
      ).toEqual([{ id: "input-1", state, hasAgentMessage: false }]);
    },
  );

  test("says that the stop has the last message of the agent", () => {
    const stop: InputRequest = { ...STOP, agentMessage: "Which one?" };

    expect(
      listRuns(
        [],
        [],
        new Map(),
        [],
        [stop],
      )("item-1")?.map((run) => run.inputRequest?.hasAgentMessage),
    ).toEqual([true]);
  });

  test("does not give the body of the last message of the agent", () => {
    const stop: InputRequest = { ...STOP, agentMessage: "Which one?" };

    expect(
      listRuns(
        [],
        [],
        new Map(),
        [],
        [stop],
      )("item-1")?.map((run) => run.inputRequest),
    ).toEqual([{ id: "input-1", state: "unanswered", hasAgentMessage: true }]);
  });

  test("gives no stop to a run that another run stopped at", () => {
    const other: InputRequest = { ...STOP, runId: "run-9" };

    expect(
      listRuns(
        [],
        [],
        new Map(),
        [],
        [other],
      )("item-1")?.map((run) => run.inputRequest),
    ).toEqual([null]);
  });

  test("gives the note that a continuation run received", () => {
    const continued: InputRequest = {
      ...STOP,
      runId: "run-0",
      note: "Use the second option.",
      answeredAt: NOW,
      answeredEntry: null,
      continuationRunId: "run-1",
    };

    expect(
      listRuns(
        [],
        [],
        new Map(),
        [],
        [continued],
      )("item-1")?.map((run) => run.continuesInputRequest),
    ).toEqual([{ id: "input-1", note: "Use the second option.", entry: null }]);
  });

  test("gives no note to a run that no stop started", () => {
    expect(
      listRuns(
        [],
        [],
        new Map(),
        [],
        [STOP],
      )("item-1")?.map((run) => run.continuesInputRequest),
    ).toEqual([null]);
  });

  describe("the posting of a review", () => {
    const VIEW: ReviewPostView = {
      post: null,
      trigger: "label",
      followsHeadSha: null,
      replyStreak: 0,
      lineComments: 0,
      requested: false,
      requestedEntry: null,
      mode: "read_only",
      unreadFiles: null,
      reads: {
        started: 1,
        audited: 1,
        reads: 3,
        matched: 3,
        outside: 0,
        unconfirmed: 0,
        unknown: 0,
      },
    };
    const reviewPostOf = (settings: Partial<FactorySettings>) =>
      listRuns(
        [],
        [],
        new Map(),
        [],
        [],
        new Map([["run-1", VIEW]]),
        settings,
      )("item-1")?.map((run) => run.reviewPost);

    test("adds the state of the posting and the reads to the run of a review", () => {
      expect(
        reviewPostOf({
          pullRequestReview: true,
          pullRequestReviewPosting: true,
        }),
      ).toEqual([
        {
          ...VIEW,
          enabled: true,
          draftUnwatched: false,
          postRequest: "unavailable",
          reviewOn: true,
          rereviewLimit: 3,
          threadResolves: [],
        },
      ]);
    });

    describe("the resolves of the threads of the previous review", () => {
      const waiting: ThreadResolve = {
        state: "failed",
        reason: "unread_reply",
        attempts: 0,
        updatedAt: NOW,
      };
      // 再レビューを `sentAt` に送った。
      const resolvesSentAt = (sentAt: Date) =>
        listRuns(
          [],
          [],
          new Map(),
          [],
          [],
          new Map([
            [
              "run-1",
              {
                ...VIEW,
                post: {
                  state: "posted" as const,
                  reason: null,
                  attempts: 1,
                  url: null,
                  draft: false,
                  headMoved: null,
                  status: null,
                  updatedAt: sentAt,
                },
              },
            ],
          ]),
          {},
          new Map(),
          new Map(),
          ITEM,
          [RUN],
          undefined,
          new Map([["run-1", [waiting]]]),
        )("item-1")?.[0]?.reviewPost?.threadResolves;

      test("adds the records, counted by the result", () => {
        expect(resolvesSentAt(NOW)).toEqual([
          { state: "failed", reason: "unread_reply", retry: true, count: 1 },
        ]);
      });

      test("says that they are tried again within the period of posting", () => {
        expect(
          resolvesSentAt(new Date(NOW.getTime() - POST_WINDOW_MS))?.map(
            (count) => count.retry,
          ),
        ).toEqual([true]);
      });

      test("says that they are not tried again after the period of posting", () => {
        expect(
          resolvesSentAt(new Date(NOW.getTime() - POST_WINDOW_MS - 1))?.map(
            (count) => count.retry,
          ),
        ).toEqual([false]);
      });

      test("says that they are not tried again for a review that was not posted", () => {
        expect(
          listRuns(
            [],
            [],
            new Map(),
            [],
            [],
            new Map([["run-1", VIEW]]),
            {},
            new Map(),
            new Map(),
            ITEM,
            [RUN],
            undefined,
            new Map([["run-1", [waiting]]]),
          )("item-1")?.[0]?.reviewPost?.threadResolves,
        ).toEqual([
          { state: "failed", reason: "unread_reply", retry: false, count: 1 },
        ]);
      });
    });

    test("says that the posting is off when only the review is on", () => {
      expect(
        reviewPostOf({
          pullRequestReview: true,
          pullRequestReviewPosting: false,
        })?.[0]?.enabled,
      ).toBe(false);
    });

    test("says that the posting is off when the review is off", () => {
      expect(
        reviewPostOf({
          pullRequestReview: false,
          pullRequestReviewPosting: true,
        })?.[0]?.enabled,
      ).toBe(false);
    });

    describe("a draft that was written long ago", () => {
      const draftAt = (updatedAt: Date) =>
        listRuns(
          [],
          [],
          new Map(),
          [],
          [],
          new Map([
            [
              "run-1",
              {
                ...VIEW,
                post: {
                  state: "posted_draft" as const,
                  reason: null,
                  attempts: 1,
                  url: null,
                  draft: true,
                  headMoved: null,
                  status: null,
                  updatedAt,
                },
              },
            ],
          ]),
        )("item-1")?.[0]?.reviewPost?.draftUnwatched;

      test("is not watched any more after the watch", () => {
        expect(
          draftAt(new Date(NOW.getTime() - REVIEW_DRAFT_WATCH_MS - 1)),
        ).toBe(true);
      });

      test("is still watched within the watch", () => {
        expect(
          draftAt(new Date(NOW.getTime() - REVIEW_DRAFT_WATCH_MS + 1000)),
        ).toBe(false);
      });
    });

    test("gives nothing to a run that is not a review", () => {
      expect(listRuns()("item-1")?.map((run) => run.reviewPost)).toEqual([
        null,
      ]);
    });

    describe("the request of a human to post", () => {
      const REVIEW_ITEM: WorkItem = {
        ...ITEM,
        kind: "review",
        status: "reported",
      };
      const REPORT: ReviewReport = {
        outcome: "reviewed",
        stopReason: null,
        summary: "Fine.",
        findings: [],
        unverified: [],
        checked: [],
        ciFailed: false,
        aspects: null,
        headSha: "a".repeat(40),
        mode: "read_only",
        executed: false,
        ranPrCode: null,
        previous: null,
        unstructured: false,
        truncated: false,
      };
      const FINISHED_RUN: Run = {
        ...RUN,
        result: "succeeded",
        reviewReport: REPORT,
      };
      const OLDER_RUN: Run = { ...FINISHED_RUN, id: "run-0", attempt: 0 };
      const SKIPPED: ReviewPostView = {
        ...VIEW,
        post: {
          state: "skipped",
          reason: "before_enabled",
          attempts: 0,
          url: null,
          draft: false,
          headMoved: null,
          status: null,
          updatedAt: NOW,
        },
      };

      // 頼める候補のレビュー。保存先が返すものと同じ形で、記録と頼んだ印だけを変える。
      function candidateOf(view: ReviewPostView): PostableReview {
        return {
          reviewId: "review-1",
          runId: "run-1",
          workItemId: "item-1",
          pullRequestId: "PR_1",
          repository: "acme/web",
          repositoryId: "R_1",
          number: 1,
          headSha: REPORT.headSha,
          viewerLogin: "me",
          mode: "read_only",
          draftPolicy: "others",
          reads: VIEW.reads,
          unreadFiles: null,
          report: REPORT,
          previousFindings: null,
          startedAt: NOW,
          finishedAt: NOW,
          requestedAt: view.requested ? NOW : null,
          post: view.post,
          postId: null,
        };
      }

      function viewsOf(
        view: ReviewPostView,
        options: {
          readonly settings?: Partial<FactorySettings>;
          readonly item?: WorkItem;
          readonly runs?: readonly Run[];
          readonly candidate?: PostableReview | null;
        } = {},
      ) {
        return listRuns(
          [],
          [],
          new Map(),
          [],
          [],
          new Map([
            ["run-1", view],
            ["run-0", view],
          ]),
          {
            pullRequestReview: true,
            pullRequestReviewPosting: false,
            ...options.settings,
          },
          new Map(),
          new Map(),
          options.item ?? REVIEW_ITEM,
          options.runs ?? [FINISHED_RUN],
          options.candidate === null
            ? undefined
            : (options.candidate ?? candidateOf(view)),
        )("item-1")?.map((run) => run.reviewPost);
      }

      function standingOf(
        view: ReviewPostView,
        options: Parameters<typeof viewsOf>[1] = {},
      ) {
        return viewsOf(view, options)?.map((run) => run?.postRequest);
      }

      test("is open for the report of a review that was not posted", () => {
        expect(standingOf(SKIPPED)).toEqual(["requestable"]);
      });

      test("is open for a review that has no record while the posting is off", () => {
        expect(standingOf({ ...VIEW, post: null })).toEqual(["requestable"]);
      });

      test("is closed for a review that has no record while the posting is on", () => {
        expect(
          standingOf(
            { ...VIEW, post: null },
            { settings: { pullRequestReviewPosting: true } },
          ),
        ).toEqual(["unavailable"]);
      });

      test("says that a request is waiting", () => {
        expect(standingOf({ ...VIEW, post: null, requested: true })).toEqual([
          "requested",
        ]);
      });

      test("is closed when the store has no review to ask for (an item that was completed, a run that cannot be read)", () => {
        expect(standingOf(SKIPPED, { candidate: null })).toEqual([
          "unavailable",
        ]);
      });

      test("gives the screen the same answer as the use case that takes the request", () => {
        expect(
          standingOf(SKIPPED, {
            candidate: { ...candidateOf(SKIPPED), post: null },
          }),
        ).toEqual(["requestable"]);
      });

      test("is closed while the review of pull requests is off", () => {
        expect(
          standingOf(SKIPPED, { settings: { pullRequestReview: false } }),
        ).toEqual(["unavailable"]);
      });

      test("is open only for the newest run", () => {
        expect(
          standingOf(SKIPPED, { runs: [FINISHED_RUN, OLDER_RUN] }),
        ).toEqual(["requestable", "unavailable"]);
      });

      test.each([
        ["reported", true],
        ["done", false],
        ["todo", false],
      ] as const)(
        "keeps a request that waits for the round only while the item is %s: %s",
        (status, kept) => {
          expect(
            viewsOf(
              { ...VIEW, post: null, requested: true },
              { item: { ...REVIEW_ITEM, status }, candidate: null },
            )?.map((run) => run?.requested),
          ).toEqual([kept]);
        },
      );

      test("keeps the mark of a request that was written, even for a completed item", () => {
        expect(
          viewsOf(
            {
              ...VIEW,
              post: {
                state: "posted",
                reason: null,
                attempts: 1,
                url: null,
                draft: false,
                headMoved: null,
                status: null,
                updatedAt: NOW,
              },
              requested: true,
              requestedEntry: null,
            },
            { item: { ...REVIEW_ITEM, status: "done" }, candidate: null },
          )?.map((run) => run?.requested),
        ).toEqual([true]);
      });

      test.each([true, false])(
        "tells whether the review of pull requests is on (%s)",
        (on) => {
          expect(
            viewsOf(SKIPPED, { settings: { pullRequestReview: on } })?.map(
              (run) => run?.reviewOn,
            ),
          ).toEqual([on]);
        },
      );
    });
  });
});

describe("createListRuns and the pre-PR reviews", () => {
  const SKIPPED: PrePrReview = {
    runId: "run-1",
    headSha: "a".repeat(40),
    outcome: "skipped",
    reason: "empty_diff",
    report: null,
    costUsd: 0,
    activeMs: 0,
    outsideReadCount: 0,
    forcedReason: null,
    createdAt: NOW,
  };

  function reviewsOf(
    reviews: ReadonlyMap<string, readonly PrePrReview[]>,
    fixes: ReadonlyMap<string, readonly PrePrReviewFix[]> = new Map(),
  ) {
    return createListRuns({
      runs: {
        listByWorkItem: () => [RUN, { ...RUN, id: "run-2" }],
        closedPullRequestRunIds: () => new Set(),
        noCommitEndings: () => new Map(),
      },
      changeRequests: { listStartedByWorkItem: () => [] },
      posts: { listByWorkItem: () => [] },
      reviewPosts: {
        listByWorkItem: () => new Map(),
        findRequestable: () => undefined,
      },
      handoffs: { listByWorkItem: () => new Map() },
      prePrReviews: {
        listByWorkItem: () => reviews,
        listFixesByWorkItem: () => fixes,
      },
      runLaunches: { listByWorkItem: () => new Map() },
      runRecordings: { listByWorkItem: () => new Map() },
      runScreenshots: { findByRun: () => undefined },
      runRequirements: NO_REQUIREMENTS,
      requirementsRedos: NO_REDOS,
      runDesigns: NO_DESIGNS,
      designRefutations: NO_REFUTATIONS,
      designRedos: NO_REDOS,
      mockupRevisions: NO_REVISIONS,
      fixRereviews: { listByWorkItem: () => new Map() },
      threadResolves: { listByWorkItem: () => new Map() },
      findingFixes: { findingsOf: () => [] },
      fixRereviewWaits: { reasonOf: () => undefined },
      settings: { get: () => DEFAULT_FACTORY_SETTINGS },
      inputRequests: { listByWorkItem: () => [] },
      workItems: { findById: () => ITEM },
      stopResumes: () => new Map(),
      clock: { now: () => NOW },
    })("item-1");
  }

  test("adds the records of a run to that run", () => {
    expect(
      reviewsOf(new Map([["run-1", [SKIPPED]]]))?.map(
        (run) => run.prePrReviews,
      ),
    ).toEqual([[{ ...SKIPPED, fix: null }], []]);
  });

  test("keeps the order of the records, the newest last", () => {
    const later: PrePrReview = { ...SKIPPED, headSha: "b".repeat(40) };

    expect(
      reviewsOf(new Map([["run-1", [SKIPPED, later]]]))?.[0]?.prePrReviews,
    ).toEqual([
      { ...SKIPPED, fix: null },
      { ...later, fix: null },
    ]);
  });

  describe("the fix of the findings", () => {
    const FINISHED: FinishedPrePrReviewFix = {
      runId: "run-1",
      headSha: SKIPPED.headSha,
      createdAt: NOW,
      state: "finished",
      outcome: "not_fixed",
      reason: null,
      fixedHeadSha: null,
      findings: [{ status: "declined", reply: "Not needed" }],
      costUsd: 0.3,
      activeMs: 1000,
    };

    test("adds the finished fix of the reviewed commit to its record", () => {
      expect(
        reviewsOf(
          new Map([["run-1", [SKIPPED]]]),
          new Map([["run-1", [FINISHED]]]),
        )?.[0]?.prePrReviews[0]?.fix,
      ).toEqual(FINISHED);
    });

    test("adds nothing for a fix that has not finished", () => {
      expect(
        reviewsOf(
          new Map([["run-1", [SKIPPED]]]),
          new Map([
            [
              "run-1",
              [
                {
                  runId: "run-1",
                  headSha: SKIPPED.headSha,
                  createdAt: NOW,
                  state: "started",
                },
              ],
            ],
          ]),
        )?.[0]?.prePrReviews[0]?.fix,
      ).toBeNull();
    });

    test("adds nothing for the fix of another commit", () => {
      expect(
        reviewsOf(
          new Map([["run-1", [SKIPPED]]]),
          new Map([["run-1", [{ ...FINISHED, headSha: "c".repeat(40) }]]]),
        )?.[0]?.prePrReviews[0]?.fix,
      ).toBeNull();
    });

    test("adds the fix of a run to that run only", () => {
      expect(
        reviewsOf(
          new Map([["run-2", [SKIPPED]]]),
          new Map([["run-1", [FINISHED]]]),
        )?.[1]?.prePrReviews[0]?.fix,
      ).toBeNull();
    });
  });
});

describe("createListRuns and the launches of the agent", () => {
  const LAUNCH = {
    runId: "run-1",
    label: "implementing",
    claudeCodeVersion: "2.1.348",
    initializedAt: NOW,
    telemetryKey: null,
    requestedModel: null,
    requestedEffort: null,
    model: null,
    usedModels: null,
    callTotals: null,
  } as const;

  function runsOf(
    launches: ReadonlyMap<string, readonly RunLaunch[]>,
    first: Run = RUN,
  ) {
    return createListRuns({
      runs: {
        listByWorkItem: () => [first, { ...RUN, id: "run-2" }],
        closedPullRequestRunIds: () => new Set(),
        noCommitEndings: () => new Map(),
      },
      changeRequests: { listStartedByWorkItem: () => [] },
      posts: { listByWorkItem: () => [] },
      reviewPosts: {
        listByWorkItem: () => new Map(),
        findRequestable: () => undefined,
      },
      handoffs: { listByWorkItem: () => new Map() },
      prePrReviews: {
        listByWorkItem: () => new Map(),
        listFixesByWorkItem: () => new Map(),
      },
      runLaunches: { listByWorkItem: () => launches },
      runRecordings: { listByWorkItem: () => new Map() },
      runScreenshots: { findByRun: () => undefined },
      runRequirements: NO_REQUIREMENTS,
      requirementsRedos: NO_REDOS,
      runDesigns: NO_DESIGNS,
      designRefutations: NO_REFUTATIONS,
      designRedos: NO_REDOS,
      mockupRevisions: NO_REVISIONS,
      fixRereviews: { listByWorkItem: () => new Map() },
      threadResolves: { listByWorkItem: () => new Map() },
      findingFixes: { findingsOf: () => [] },
      fixRereviewWaits: { reasonOf: () => undefined },
      settings: { get: () => DEFAULT_FACTORY_SETTINGS },
      inputRequests: { listByWorkItem: () => [] },
      workItems: { findById: () => ITEM },
      stopResumes: () => new Map(),
      clock: { now: () => NOW },
    })("item-1");
  }

  function versionsOf(launches: ReadonlyMap<string, readonly RunLaunch[]>) {
    return runsOf(launches)?.map((run) => run.claudeCodeVersions);
  }

  function modelsOf(launches: ReadonlyMap<string, readonly RunLaunch[]>) {
    return runsOf(launches)?.map((run) => run.models);
  }

  function mismatchOf(launches: ReadonlyMap<string, readonly RunLaunch[]>) {
    return runsOf(launches)?.map((run) => run.modelMismatch);
  }

  const HAIKU_LAUNCH = {
    ...LAUNCH,
    requestedModel: "haiku",
    model: "claude-haiku-5-5",
    usedModels: ["claude-haiku-5-5"],
    callTotals: null,
  };

  test("adds the models that the launches of a run called to that run", () => {
    expect(modelsOf(new Map([["run-1", [HAIKU_LAUNCH]]]))).toEqual([
      ["claude-haiku-5-5"],
      [],
    ]);
  });

  test("falls back to the model of system/init when the models called are not known", () => {
    const initOnly = { ...HAIKU_LAUNCH, usedModels: null };

    expect(modelsOf(new Map([["run-1", [initOnly]]]))?.[0]).toEqual([
      "claude-haiku-5-5",
    ]);
  });

  test("flags a run whose launch ran on another family than the one requested", () => {
    const other = { ...HAIKU_LAUNCH, usedModels: ["claude-sonnet-5-5"] };

    expect(mismatchOf(new Map([["run-1", [other]]]))).toEqual([true, false]);
  });

  test("does not flag a run whose launches ran on the requested family", () => {
    expect(mismatchOf(new Map([["run-1", [HAIKU_LAUNCH]]]))?.[0]).toBe(false);
  });

  test("adds the efforts of the launches of a run to that run", () => {
    const launch = {
      ...LAUNCH,
      requestedEffort: "high",
      callTotals: [
        {
          model: "claude-opus-5-6",
          effort: "medium",
          requests: 1,
          failures: 0,
          costMicros: 1,
        },
      ],
    };

    expect(
      runsOf(new Map([["run-1", [launch]]]))?.map((run) => run.efforts),
    ).toEqual([[{ requested: "high", actual: "medium", pending: false }], []]);
  });

  test.each([
    ["running", true],
    ["paused", false],
    ["succeeded", false],
    ["failed", false],
    ["canceled", false],
  ] as const)(
    "tells whether the effort of a launch without totals may still come in a %s run",
    (result, pending) => {
      const launch = { ...LAUNCH, telemetryKey: "launch-key" };

      expect(
        runsOf(new Map([["run-1", [launch]]]), { ...RUN, result })?.[0]
          ?.efforts,
      ).toEqual([{ requested: null, actual: null, pending }]);
    },
  );

  test.each([
    ["running", null],
    ["paused", 3],
    ["succeeded", 3],
    ["failed", 3],
    ["canceled", 3],
  ] as const)(
    "adds the cost of each step of a %s run, with what it lacks once it is not running",
    (result, unrecordedUsd) => {
      const launch = {
        ...LAUNCH,
        label: "implementing" as const,
        callTotals: [
          {
            model: "claude-opus-5-6",
            effort: "medium",
            requests: 1,
            failures: 0,
            costMicros: 2_000_000,
          },
        ],
      };
      const listed = runsOf(new Map([["run-1", [launch]]]), {
        ...RUN,
        result,
        costUsd: 5,
      });

      expect(listed?.map((run) => run.costBreakdown)).toEqual([
        {
          steps: [
            {
              label: "implementing",
              costUsd: 2,
              parts: [
                { model: "claude-opus-5-6", effort: "medium", costUsd: 2 },
              ],
            },
          ],
          unrecordedUsd,
        },
        null,
      ]);
    },
  );

  test("adds the versions that the launches of a run used to that run", () => {
    expect(versionsOf(new Map([["run-1", [LAUNCH]]]))).toEqual([
      ["2.1.348"],
      [],
    ]);
  });

  test("lists each version once, in the order the launches used it", () => {
    const next = { ...LAUNCH, claudeCodeVersion: "2.1.349" };

    expect(
      versionsOf(new Map([["run-1", [LAUNCH, next, LAUNCH]]]))?.[0],
    ).toEqual(["2.1.348", "2.1.349"]);
  });

  test("leaves out the launches that reported no version", () => {
    const unknown = { ...LAUNCH, claudeCodeVersion: null };

    expect(versionsOf(new Map([["run-1", [unknown]]]))?.[0]).toEqual([]);
  });
});

describe("createListRuns and the design", () => {
  const DESIGN: RunDesign = {
    runId: "run-1",
    summary: "Add a search box",
    approach: "Filter the posts by title.",
    files: ["src/list.ts"],
    openQuestions: [],
    digest: "d".repeat(64),
    costUsd: 0.5,
    activeMs: 4000,
    approvedAt: null,
    approvedDigest: null,
    approvedEntry: null,
    createdAt: NOW,
  };

  function designsOf(
    designs: ReadonlyMap<string, RunDesign>,
    refutations: ReadonlyMap<string, FinishedDesignRefutation> = new Map(),
  ) {
    return createListRuns({
      runs: {
        listByWorkItem: () => [RUN, { ...RUN, id: "run-2" }],
        closedPullRequestRunIds: () => new Set(),
        noCommitEndings: () => new Map(),
      },
      changeRequests: { listStartedByWorkItem: () => [] },
      posts: { listByWorkItem: () => [] },
      reviewPosts: {
        listByWorkItem: () => new Map(),
        findRequestable: () => undefined,
      },
      handoffs: { listByWorkItem: () => new Map() },
      prePrReviews: {
        listByWorkItem: () => new Map(),
        listFixesByWorkItem: () => new Map(),
      },
      runLaunches: { listByWorkItem: () => new Map() },
      runRecordings: { listByWorkItem: () => new Map() },
      runScreenshots: { findByRun: () => undefined },
      runRequirements: NO_REQUIREMENTS,
      requirementsRedos: NO_REDOS,
      designRefutations: { listByWorkItem: () => refutations },
      runDesigns: { ...NO_DESIGNS, listByWorkItem: () => designs },
      designRedos: NO_REDOS,
      mockupRevisions: NO_REVISIONS,
      fixRereviews: { listByWorkItem: () => new Map() },
      threadResolves: { listByWorkItem: () => new Map() },
      findingFixes: { findingsOf: () => [] },
      fixRereviewWaits: { reasonOf: () => undefined },
      settings: { get: () => DEFAULT_FACTORY_SETTINGS },
      inputRequests: { listByWorkItem: () => [] },
      workItems: { findById: () => ITEM },
      stopResumes: () => new Map(),
      clock: { now: () => NOW },
    })("item-1");
  }

  test("adds the design of a run to that run and leaves the others without one", () => {
    expect(
      designsOf(new Map([["run-1", DESIGN]]))?.map((run) => run.design),
    ).toEqual([DESIGN, null]);
  });

  test("adds the refutation of the design to its run and leaves the others without one", () => {
    const refutation: FinishedDesignRefutation = {
      state: "finished",
      runId: "run-1",
      createdAt: NOW,
      costUsd: 0.9,
      activeMs: 2000,
      outcome: "failed",
      reason: "no_report",
    };

    expect(
      designsOf(
        new Map([["run-1", DESIGN]]),
        new Map([["run-1", refutation]]),
      )?.map((run) => run.designRefutation),
    ).toEqual([refutation, null]);
  });
});

describe("createListRuns and the redo of the design", () => {
  const AT = new Date("2026-12-06T09:00:00.000Z");
  const GATE: Run = {
    ...RUN,
    id: "run-2",
    result: "paused",
    pauseReason: "design_review",
    pattern: "design_first",
    continuesRunId: "run-1",
  };
  const FIRST: Run = { ...RUN, id: "run-1", result: "canceled" };
  const DESIGN_OF_GATE: RunDesign = {
    runId: "run-2",
    summary: "Add a search box",
    approach: "Filter the posts by title.",
    files: [],
    openQuestions: [],
    digest: "d".repeat(64),
    costUsd: 0.5,
    activeMs: 4000,
    approvedAt: null,
    approvedDigest: null,
    approvedEntry: null,
    createdAt: NOW,
  };
  const REDO = {
    runId: "run-2",
    previousRunId: "run-1",
    note: "Keep the API",
    entry: null,
    createdAt: AT,
  };

  function listed(
    options: {
      redone?: number;
      designs?: boolean;
      approved?: boolean;
      resumeRequested?: boolean;
    } = {},
  ) {
    const recordedOf = (): ReadonlyMap<string, RunDesign> =>
      options.designs === false
        ? new Map()
        : new Map([
            [
              "run-2",
              options.approved === true
                ? {
                    ...DESIGN_OF_GATE,
                    approvedAt: AT,
                    approvedDigest: DESIGN_OF_GATE.digest,
                    approvedEntry: null,
                  }
                : DESIGN_OF_GATE,
            ],
          ]);
    return createListRuns({
      runs: {
        listByWorkItem: () => [
          options.resumeRequested === true
            ? { ...GATE, resumeRequestedAt: AT }
            : GATE,
          FIRST,
        ],
        closedPullRequestRunIds: () => new Set(),
        noCommitEndings: () => new Map(),
      },
      changeRequests: { listStartedByWorkItem: () => [] },
      posts: { listByWorkItem: () => [] },
      reviewPosts: {
        listByWorkItem: () => new Map(),
        findRequestable: () => undefined,
      },
      handoffs: { listByWorkItem: () => new Map() },
      prePrReviews: {
        listByWorkItem: () => new Map(),
        listFixesByWorkItem: () => new Map(),
      },
      runLaunches: { listByWorkItem: () => new Map() },
      runRecordings: { listByWorkItem: () => new Map() },
      runScreenshots: { findByRun: () => undefined },
      runRequirements: NO_REQUIREMENTS,
      requirementsRedos: NO_REDOS,
      designRefutations: NO_REFUTATIONS,
      runDesigns: {
        ...NO_DESIGNS,
        listByWorkItem: () => recordedOf(),
        findByRun: (runId) => recordedOf().get(runId),
      },
      designRedos: {
        listByWorkItem: () => new Map([["run-2", REDO]]),
        // 流れは、作業のフォルダを持つ実行 run-1 のものだけを数える。
        listInFlow: (ownerRunId) =>
          ownerRunId === "run-1"
            ? Array.from({ length: options.redone ?? 1 }, () => ({
                ...REDO,
                attempt: 2,
              }))
            : [],
      },
      mockupRevisions: NO_REVISIONS,
      fixRereviews: { listByWorkItem: () => new Map() },
      threadResolves: { listByWorkItem: () => new Map() },
      findingFixes: { findingsOf: () => [] },
      fixRereviewWaits: { reasonOf: () => undefined },
      settings: { get: () => DEFAULT_FACTORY_SETTINGS },
      inputRequests: { listByWorkItem: () => [] },
      workItems: { findById: () => ITEM },
      stopResumes: () => new Map(),
      clock: { now: () => NOW },
    })("item-1");
  }

  test("adds the note of the person to the run that redoes the design", () => {
    expect(listed()?.map((run) => run.designRedo)).toEqual([
      { note: "Keep the API", entry: null },
      null,
    ]);
  });

  test("marks the run that ended because of the redo", () => {
    expect(listed()?.map((run) => run.designRedone)).toEqual([false, true]);
  });

  test("tells that another redo is possible below the limit", () => {
    expect(listed({ redone: 1 })?.map((run) => run.designRedoable)).toEqual([
      true,
      false,
    ]);
  });

  test("tells that no redo is possible at the limit", () => {
    expect(listed({ redone: 2 })?.map((run) => run.designRedoable)).toEqual([
      false,
      false,
    ]);
  });

  test("does not offer a redo for a design that a person approved", () => {
    expect(
      listed({ approved: true })?.map((run) => run.designRedoable),
    ).toEqual([false, false]);
  });

  test("does not offer a redo for a run that already asks to resume", () => {
    expect(
      listed({ resumeRequested: true })?.map((run) => run.designRedoable),
    ).toEqual([false, false]);
  });

  test("does not offer a redo for a run without a design", () => {
    expect(
      listed({ designs: false })?.map((run) => run.designRedoable),
    ).toEqual([false, false]);
  });
});

describe("createListRuns and the redo of the requirements at the gate of the design", () => {
  const AT = new Date("2026-12-06T09:00:00.000Z");
  const LATER = new Date("2026-12-06T10:00:00.000Z");
  const GATE: Run = {
    ...RUN,
    id: "run-2",
    result: "paused",
    pauseReason: "design_review",
    pattern: "requirements_design_first",
    continuesRunId: "run-1",
  };
  const FIRST: Run = { ...RUN, id: "run-1", result: "canceled" };
  const REQUIREMENTS: RunRequirements = {
    runId: "run-1",
    summary: "Readers can search the posts by title",
    acceptanceCriteria: ["Typing narrows the list to matching titles"],
    constraints: [],
    outOfScope: [],
    openQuestions: [],
    digest: "f".repeat(64),
    costUsd: 0.5,
    activeMs: 4000,
    approvedAt: AT,
    approvedDigest: "f".repeat(64),
    approvedEntry: null,
    createdAt: AT,
  };
  const DESIGN: RunDesign = {
    runId: "run-2",
    summary: "Add a search box",
    approach: "Filter the posts by title.",
    files: [],
    openQuestions: [],
    digest: "d".repeat(64),
    costUsd: 0.5,
    activeMs: 4000,
    approvedAt: null,
    approvedDigest: null,
    approvedEntry: null,
    createdAt: LATER,
  };
  const redo = (attempt: number) => ({
    runId: "run-x",
    previousRunId: "run-1",
    note: "Keep the API",
    entry: null,
    createdAt: AT,
    attempt,
  });

  function listed(
    options: {
      run?: Run;
      requirements?: RunRequirements | null;
      requirementsRedone?: number;
      // 要件を書いた実行の回。省くと、設計のやり直しの実行より前の回。
      requirementsAttempt?: number;
      // 設計のやり直しで足した実行の回。
      designRedoAttempts?: readonly number[];
    } = {},
  ) {
    const requirements =
      options.requirements === undefined ? REQUIREMENTS : options.requirements;
    return createListRuns({
      runs: {
        listByWorkItem: () => [options.run ?? GATE, FIRST],
        closedPullRequestRunIds: () => new Set(),
        noCommitEndings: () => new Map(),
      },
      changeRequests: { listStartedByWorkItem: () => [] },
      posts: { listByWorkItem: () => [] },
      reviewPosts: {
        listByWorkItem: () => new Map(),
        findRequestable: () => undefined,
      },
      handoffs: { listByWorkItem: () => new Map() },
      prePrReviews: {
        listByWorkItem: () => new Map(),
        listFixesByWorkItem: () => new Map(),
      },
      runLaunches: { listByWorkItem: () => new Map() },
      runRecordings: { listByWorkItem: () => new Map() },
      runScreenshots: { findByRun: () => undefined },
      runRequirements: {
        ...NO_REQUIREMENTS,
        findLatestOfFlow: (owner) =>
          owner === "run-1" && requirements !== null
            ? { ...requirements, attempt: options.requirementsAttempt ?? 1 }
            : undefined,
      },
      requirementsRedos: {
        listByWorkItem: () => new Map(),
        listInFlow: () =>
          Array.from({ length: options.requirementsRedone ?? 0 }, () =>
            redo(2),
          ),
      },
      designRefutations: NO_REFUTATIONS,
      runDesigns: {
        ...NO_DESIGNS,
        listByWorkItem: () => new Map([["run-2", DESIGN]]),
        findByRun: (runId) => (runId === "run-2" ? DESIGN : undefined),
      },
      designRedos: {
        listByWorkItem: () => new Map(),
        listInFlow: () => (options.designRedoAttempts ?? []).map(redo),
      },
      mockupRevisions: NO_REVISIONS,
      fixRereviews: { listByWorkItem: () => new Map() },
      threadResolves: { listByWorkItem: () => new Map() },
      findingFixes: { findingsOf: () => [] },
      fixRereviewWaits: { reasonOf: () => undefined },
      settings: { get: () => DEFAULT_FACTORY_SETTINGS },
      inputRequests: { listByWorkItem: () => [] },
      workItems: { findById: () => ITEM },
      stopResumes: () => new Map(),
      clock: { now: () => NOW },
    })("item-1");
  }

  test("gives the digest of the approved requirements of the flow to the run at the gate", () => {
    expect(listed()?.map((run) => run.requirementsRedoDigestAtDesign)).toEqual([
      "f".repeat(64),
      null,
    ]);
  });

  test("does not call it a redo at the gate of the requirements", () => {
    expect(listed()?.map((run) => run.requirementsRedoable)).toEqual([
      false,
      false,
    ]);
  });

  test("gives no digest for requirements that no one approved", () => {
    expect(
      listed({
        requirements: {
          ...REQUIREMENTS,
          approvedAt: null,
          approvedDigest: null,
          approvedEntry: null,
        },
      })?.map((run) => run.requirementsRedoDigestAtDesign),
    ).toEqual([null, null]);
  });

  test("gives no digest when the flow has no requirements", () => {
    expect(
      listed({ requirements: null })?.map(
        (run) => run.requirementsRedoDigestAtDesign,
      ),
    ).toEqual([null, null]);
  });

  test("gives no digest once the redos of the requirements reached the limit", () => {
    expect(
      listed({ requirementsRedone: 2 })?.map(
        (run) => run.requirementsRedoDigestAtDesign,
      ),
    ).toEqual([null, null]);
  });

  test("gives no digest in a pattern that writes no requirements", () => {
    expect(
      listed({ run: { ...GATE, pattern: "design_first" } })?.map(
        (run) => run.requirementsRedoDigestAtDesign,
      ),
    ).toEqual([null, null]);
  });

  test("gives no digest to a run that already asks to resume", () => {
    expect(
      listed({ run: { ...GATE, resumeRequestedAt: AT } })?.map(
        (run) => run.requirementsRedoDigestAtDesign,
      ),
    ).toEqual([null, null]);
  });

  test("does not count the redos of the design asked for the earlier requirements", () => {
    // 要件は、設計のやり直しの後で書き直された。
    expect(
      listed({
        requirementsAttempt: 4,
        designRedoAttempts: [2, 3],
      })?.map((run) => run.designRedoable),
    ).toEqual([true, false]);
  });

  test("counts the redos of the design asked for the newest requirements", () => {
    expect(
      listed({ designRedoAttempts: [2, 3] })?.map((run) => run.designRedoable),
    ).toEqual([false, false]);
  });
});
