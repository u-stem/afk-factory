import { describe, expect, test } from "bun:test";

import { factoryStopsOf } from "@/server/application/factory-stops";
import {
  createFindingFixProgress,
  type FindingFixProgress,
} from "@/server/application/finding-fix-progress";
import type { FindingEntryRecord } from "@/server/application/ports/finding-fix-store";
import type { FixRereviewState } from "@/server/application/ports/fix-rereview-store";
import type {
  HandoffCandidate,
  HandoffRecord,
} from "@/server/application/ports/review-handoff-store";
import type {
  ChangeRequest,
  ChangeRequestEntryKind,
} from "@/server/domain/change-request";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { FindingEntryFacts } from "@/server/domain/finding-fix-status";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { ReviewPostState } from "@/server/domain/review-post";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const AT = new Date("2026-12-12T09:00:00.000Z");
const LATER = new Date("2026-12-12T12:00:00.000Z");
const REVIEW_RUN = "run-review";

type Idle = "auto_run_off" | "usage_limited" | "usage_threshold";

// 利用の理由から、最後の利用の知らせを作る。
function rateLimitOf(idle: Idle | undefined) {
  if (idle !== "usage_limited" && idle !== "usage_threshold") return null;
  return {
    recordedAt: AT,
    info: {
      status: idle === "usage_limited" ? "rejected" : "allowed_warning",
      resetsAt: LATER,
      limitType: "seven_day",
      observedAt: AT,
      windows: [{ key: "seven_day", utilization: 0.99, resetsAt: LATER }],
    },
  } as const;
}

function facts(overrides: Partial<FindingEntryFacts> = {}): FindingEntryFacts {
  return {
    requestId: "request-1",
    requestedAt: AT,
    request: "queued",
    fixRun: null,
    reply: null,
    ...overrides,
  };
}

function record(
  findingIndex: number,
  overrides: Partial<FindingEntryFacts> = {},
): FindingEntryRecord {
  return {
    reviewRunId: REVIEW_RUN,
    findingIndex,
    workItemId: "origin",
    facts: facts(overrides),
  };
}

function queuedRequest(kind: ChangeRequestEntryKind): ChangeRequest {
  return {
    id: "request-1",
    workItemId: "origin",
    originRunId: "run-origin",
    entries: [{ id: "entry-1", kind, body: "Body", github: null, reply: null }],
    requestedAt: AT,
    runId: null,
    withdrawnAt: null,
  };
}

const HEAD = "a".repeat(40);

function workItem(status: WorkItemStatus): WorkItem {
  return {
    id: "item",
    source: "ui",
    number: 1,
    title: "Item",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status,
    position: 0,
    effectiveProductId: null,
    createdAt: AT,
    updatedAt: AT,
  };
}

const REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "Done.",
  findings: [
    {
      path: null,
      line: null,
      label: "nits",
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

/** まだ判断していないレビューの実行。 */
type Undecided = {
  readonly postRequested?: boolean;
  readonly post: ReviewPostState | null;
  readonly trusted?: boolean;
  readonly originStatus?: WorkItemStatus;
};

// 番号の表から、元のタスクを作る。表にない ID は、記録の書き損じなので、例外にする。
function originWithNumber(
  id: string,
  numbers: Readonly<Record<string, number>>,
): WorkItem {
  const number = numbers[id];
  if (number === undefined) throw new Error(`no origin number for ${id}`);
  return { ...workItem("in_review"), id, number };
}

function progress(
  options: {
    /** 元のタスクが消えている。 */
    readonly originGone?: boolean;
    /** 判断していない実行。省くと、候補がない。 */
    readonly undecided?: Undecided;
    readonly throws?: boolean;
    /** 判断していない実行を読むと、例外を投げる。 */
    readonly undecidedThrows?: boolean;
    readonly onError?: (error: unknown) => void;
    readonly records?: readonly FindingEntryRecord[];
    readonly handoff?: HandoffRecord["outcome"] | null;
    readonly rereview?: FixRereviewState;
    readonly settings?: Partial<FactorySettings>;
    readonly queued?: ChangeRequest;
    readonly labelPresent?: boolean;
    /**
     * 元のタスクの ID ごとの番号。渡すと、元のタスクは、引いた ID とその番号を持つ。
     *
     * 渡したときは、`onError` を省くと、受けた例外を投げ直す。本体が例外を捕まえて null にするので、ID の書き損じを、テストの失敗として出すため。
     */
    readonly originNumbers?: Readonly<Record<string, number>>;
    readonly idle?: Idle | undefined;
    /** 更新の準備のために、新しい作業の開始を止めているか。 */
    readonly held?: boolean;
    /** 自動の更新を予約できるか。 */
    readonly updatePending?: boolean;
    /** 枠が全部使われているか。 */
    readonly busy?: boolean;
  } = {},
): FindingFixProgress {
  const handoff =
    options.handoff === undefined ? "handed_off" : options.handoff;
  const undecided = options.undecided;
  const candidate: HandoffCandidate | undefined =
    undecided === undefined
      ? undefined
      : {
          runId: REVIEW_RUN,
          reviewItemId: "review",
          pullRequest: {
            id: "PR_1",
            repository: "acme/blog",
            repositoryId: "R_1",
            number: 7,
            url: "https://github.com/acme/blog/pull/7",
          },
          report: REPORT,
          findingCount: 1,
          trusted: undecided.trusted ?? true,
          allowedMode: "executing",
          post: undecided.post,
          postRequested: undecided.postRequested ?? false,
          finishedAt: AT,
          rounds: 0,
        };
  return createFindingFixProgress({
    entries: {
      listByReviewRun: () => {
        if (options.throws === true) throw new Error("invalid row");
        return options.records ?? [];
      },
    },
    handoffs: {
      findByRunId: () =>
        handoff === null
          ? undefined
          : { outcome: handoff, findingCount: 2, decidedAt: AT },
      findUndecided: () => {
        if (options.undecidedThrows === true) throw new Error("invalid row");
        return candidate;
      },
    },
    workItems: {
      findById: (id) =>
        id === "review"
          ? workItem("reported")
          : options.originGone === true
            ? undefined
            : options.originNumbers === undefined
              ? workItem("in_review")
              : originWithNumber(id, options.originNumbers),
    },
    pullRequests: { findByWorkItem: () => undefined },
    origins: {
      originForHandoff: () => ({
        item: workItem(undecided?.originStatus ?? "in_review"),
        originRunId: "run-origin",
        verified: true,
        current: true,
      }),
    },
    runs: { lastPushedSha: () => HEAD },
    clock: { now: () => AT },
    onError:
      options.onError ??
      (options.originNumbers === undefined
        ? () => undefined
        : (error) => {
            throw error;
          }),
    fixRereviews: {
      listByWorkItem: () =>
        new Map(
          options.rereview === undefined
            ? []
            : [[REVIEW_RUN, options.rereview] as const],
        ),
    },
    changeRequests: { findQueued: () => options.queued },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: true,
        pullRequestReviewPosting: true,
        ...options.settings,
      }),
    },
    findingHolds: {
      labelOf: () => (options.labelPresent === false ? "gone" : "present"),
    },
    // 着手の確かめと同じ本物で決める。並びを、テストに写さないため。
    factoryStops: (humanWork) =>
      factoryStopsOf(
        {
          hold: { active: () => options.held ?? false },
          update: { canReserveAutomatic: () => options.updatePending ?? false },
          status: { lastRateLimit: () => rateLimitOf(options.idle) },
          clock: { now: () => AT },
          runs: { listRunning: () => [], findById: () => undefined },
          control: { activeRunIds: () => (options.busy ? ["run-9"] : []) },
        },
        {
          humanWork,
          settings: {
            ...DEFAULT_FACTORY_SETTINGS,
            autoRun: options.idle !== "auto_run_off",
            parallelRuns: 1,
          },
          paused: [],
        },
      ),
  });
}

const REVIEW = { id: "review", status: "reported", runId: REVIEW_RUN } as const;

describe("findingsOf", () => {
  test("returns nothing for a review that was not handed off", () => {
    expect(progress().findingsOf(REVIEW_RUN)).toEqual([]);
  });

  test("returns the status of each finding in order of the finding", () => {
    const records = [
      record(1, {
        request: "started",
        fixRun: { result: "failed", pushed: false },
      }),
      record(0),
    ];

    expect(progress({ records }).findingsOf(REVIEW_RUN)).toEqual([
      { index: 0, status: "fixing" },
      { index: 1, status: "failed" },
    ]);
  });

  test("carries the reason of a declined finding", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "succeeded", pushed: false },
        reply: { kind: "decline", body: "Not needed." },
      }),
    ];

    expect(progress({ records }).findingsOf(REVIEW_RUN)).toEqual([
      { index: 0, status: "declined", reply: "Not needed." },
    ]);
  });

  test("carries the answer of an answered finding", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "succeeded", pushed: false },
        reply: { kind: "answer", body: "It is on purpose." },
      }),
    ];

    expect(progress({ records }).findingsOf(REVIEW_RUN)).toEqual([
      { index: 0, status: "answered", reply: "It is on purpose." },
    ]);
  });

  test("leaves out a finding that has nothing to say", () => {
    const records = [record(0, { request: "withdrawn" })];

    expect(progress({ records }).findingsOf(REVIEW_RUN)).toEqual([]);
  });

  test("reads the newest entry of a finding that was carried over", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "failed", pushed: false },
      }),
      record(0, {
        requestId: "request-2",
        requestedAt: new Date(AT.getTime() + 1),
      }),
    ];

    expect(progress({ records }).findingsOf(REVIEW_RUN)).toEqual([
      { index: 0, status: "fixing" },
    ]);
  });
});

describe("waitOf", () => {
  test("does not wait when the review is not waiting for the person", () => {
    const wait = progress({ records: [record(0)] }).waitOf({
      ...REVIEW,
      status: "todo",
    });

    expect(wait).toBeNull();
  });

  test("does not wait for a review that has no run", () => {
    const wait = progress({ records: [record(0)] }).waitOf({
      ...REVIEW,
      runId: null,
    });

    expect(wait).toBeNull();
  });

  test("does not wait when the findings were not handed off", () => {
    const wait = progress({ records: [record(0)], handoff: null }).waitOf(
      REVIEW,
    );

    expect(wait).toBeNull();
  });

  test("does not wait when the hand-off was refused", () => {
    const wait = progress({
      records: [record(0)],
      handoff: "limit_reached",
    }).waitOf(REVIEW);

    expect(wait).toBeNull();
  });

  test("waits for a queued request that will start", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
    }).waitOf(REVIEW);

    expect(wait).toBe("fix_queued");
  });

  test("waits for a queued request when the queue cannot be read", () => {
    const wait = progress({ records: [record(0)] }).waitOf(REVIEW);

    expect(wait).toBe("fix_queued");
  });

  test("waits for a fix run that is running", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "running", pushed: false },
      }),
    ];

    expect(progress({ records }).waitOf(REVIEW)).toBe("fix_running");
  });

  test("does not wait for a request that the setting holds back", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
      settings: { reviewFindingFix: false },
    }).waitOf(REVIEW);

    expect(wait).toBeNull();
  });

  test("does not wait for a request whose label is gone", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
      labelPresent: false,
    }).waitOf(REVIEW);

    expect(wait).toBeNull();
  });

  test("does not wait for a finding-only request while auto run is off", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
      idle: "auto_run_off",
    }).waitOf(REVIEW);

    expect(wait).toBeNull();
  });

  test("waits for a request that a person asked for even when auto run is off", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("screen"),
      idle: "auto_run_off",
    }).waitOf(REVIEW);

    expect(wait).toBe("fix_queued");
  });

  test.each<
    [
      string,
      ChangeRequestEntryKind,
      NonNullable<Parameters<typeof progress>[0]>,
      string | null,
    ]
  >([
    ["the hold", "review_finding", { held: true }, "fix_update_hold"],
    [
      "the automatic update",
      "review_finding",
      { updatePending: true },
      "fix_update_pending",
    ],
    [
      "the update for a request that a person asked for",
      "screen",
      { updatePending: true, idle: "auto_run_off" },
      "fix_update_pending",
    ],
    [
      "the usage limit before the hold",
      "review_finding",
      { held: true, idle: "usage_limited" },
      "fix_usage_limit",
    ],
    [
      "nothing while a person has to turn auto run on, also during the hold",
      "review_finding",
      { held: true, idle: "auto_run_off" },
      null,
    ],
    [
      "only the queue while all slots are taken",
      "review_finding",
      { busy: true },
      "fix_queued",
    ],
  ])("tells %s", (_case, kind, options, expected) => {
    const review = progress({
      records: [record(0)],
      queued: queuedRequest(kind),
      ...options,
    });

    expect<string | null>(review.waitOf(REVIEW)).toBe(expected);
  });

  test("tells the usage limit that holds a queued request", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
      idle: "usage_limited",
    }).waitOf(REVIEW);

    expect(wait).toBe("fix_usage_limit");
  });

  test("tells the usage threshold that holds a finding-only request", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
      idle: "usage_threshold",
    }).waitOf(REVIEW);

    expect(wait).toBe("fix_usage_threshold");
  });

  test("does not tell the usage threshold for a request that a person asked for", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("screen"),
      idle: "usage_threshold",
    }).waitOf(REVIEW);

    expect(wait).toBe("fix_queued");
  });

  test("waits for the re-review after the fix was pushed", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "succeeded", pushed: true },
        reply: { kind: "fix", body: "Fixed." },
      }),
    ];

    expect(
      progress({ records, rereview: { kind: "pending" } }).waitOf(REVIEW),
    ).toBe("rereview_pending");
  });

  test("does not wait for the re-review that was decided", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "succeeded", pushed: true },
        reply: { kind: "fix", body: "Fixed." },
      }),
    ];

    expect(
      progress({
        records,
        rereview: { kind: "decided", outcome: "head_moved" },
      }).waitOf(REVIEW),
    ).toBeNull();
  });

  test("hands an invalid re-review row of the run to onError and does not wait", () => {
    const error = new Error("Invalid fix re-review row");
    const errors: unknown[] = [];
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "succeeded", pushed: true },
      }),
    ];

    const wait = progress({
      records,
      rereview: { kind: "invalid", error },
      onError: (each) => errors.push(each),
    }).waitOf(REVIEW);

    expect(wait).toBeNull();
    expect(errors).toEqual([error]);
  });

  test("does not wait for the re-review when the setting is off", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "succeeded", pushed: true },
        reply: { kind: "fix", body: "Fixed." },
      }),
    ];

    expect(
      progress({
        records,
        rereview: { kind: "pending" },
        settings: { reviewFindingFix: false },
      }).waitOf(REVIEW),
    ).toBeNull();
  });

  test("does not wait for the re-review when the review is off", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "succeeded", pushed: true },
        reply: { kind: "fix", body: "Fixed." },
      }),
    ];

    expect(
      progress({
        records,
        rereview: { kind: "pending" },
        settings: { pullRequestReview: false },
      }).waitOf(REVIEW),
    ).toBeNull();
  });

  test("does not wait once every finding failed", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "failed", pushed: false },
      }),
    ];

    expect(progress({ records }).waitOf(REVIEW)).toBeNull();
  });
});

describe("waitOf when the origin item was deleted", () => {
  const fixed = record(0, {
    request: "started",
    fixRun: { result: "succeeded", pushed: true },
    reply: { kind: "fix", body: "Fixed." },
  });

  test("does not wait for a queued request that will never start", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
      originGone: true,
    }).waitOf(REVIEW);

    expect(wait).toBeNull();
  });

  test("does not wait for the re-review of a deleted origin", () => {
    const wait = progress({
      records: [fixed],
      rereview: { kind: "pending" },
      originGone: true,
    }).waitOf(REVIEW);

    expect(wait).toBeNull();
  });

  test("gives no fixing state to a finding of a deleted origin", () => {
    expect(
      progress({ records: [record(0)], originGone: true }).findingsOf(
        REVIEW_RUN,
      ),
    ).toEqual([]);
  });

  test("keeps the settled state of a finding of a deleted origin", () => {
    expect(
      progress({ records: [fixed], originGone: true }).findingsOf(REVIEW_RUN),
    ).toEqual([{ index: 0, status: "fixed" }]);
  });
});

describe("waitOf when a row cannot be read", () => {
  test("returns no wait, so that the review stays the person's turn", () => {
    const wait = progress({ throws: true }).waitOf(REVIEW);

    expect(wait).toBeNull();
  });

  test("hands the error to onError", () => {
    const errors: unknown[] = [];

    progress({ throws: true, onError: (error) => errors.push(error) }).waitOf(
      REVIEW,
    );

    expect(errors).toHaveLength(1);
  });
});

describe("waitOf before the hand-off is decided", () => {
  const undecided = (options: Undecided) =>
    progress({ handoff: null, undecided: options }).waitOf(REVIEW);

  test("waits while the post is not settled", () => {
    expect(undecided({ post: null })).toBe("handoff_pending");
  });

  test("waits while the origin item is busy", () => {
    expect(undecided({ post: "posted", originStatus: "running" })).toBe(
      "handoff_pending",
    );
  });

  test("does not wait when the hand-off would be refused", () => {
    expect(undecided({ post: "posted", trusted: false })).toBeNull();
  });

  test("does not wait when the records let the hand-off go on to GitHub", () => {
    expect(undecided({ post: "posted" })).toBeNull();
  });

  test.each(["posted_draft", "waiting_pending_review"] as const)(
    "does not wait for a post that a person has to settle (%s)",
    (post) => {
      expect(undecided({ post })).toBeNull();
    },
  );

  test("does not wait when no run is waiting to be decided", () => {
    expect(progress({ handoff: null }).waitOf(REVIEW)).toBeNull();
  });

  test("does not wait while the review is off, because no round runs", () => {
    const wait = progress({
      handoff: null,
      undecided: { post: null },
      settings: { pullRequestReview: false },
    }).waitOf(REVIEW);

    expect(wait).toBeNull();
  });

  test("does not wait when the setting refuses the hand-off", () => {
    const wait = progress({
      handoff: null,
      undecided: { post: null },
      settings: { reviewFindingFix: false },
    }).waitOf(REVIEW);

    expect(wait).toBeNull();
  });
});

describe("handoffUndecided", () => {
  const undecided = (
    options: Undecided,
    settings: Partial<FactorySettings> = {},
  ) =>
    progress({ handoff: null, undecided: options, settings }).handoffUndecided(
      REVIEW_RUN,
    );

  test("waits while the records tell the hand-off to wait", () => {
    expect(undecided({ post: null })).toBe(true);
  });

  // `waitOf` は待たないが、GitHub を読んで判断を書くまでは、判断が書かれていない。
  test("waits while the records let the hand-off go on to GitHub", () => {
    expect(undecided({ post: "posted" })).toBe(true);
  });

  test("does not wait when the hand-off would be refused", () => {
    expect(undecided({ post: "posted", trusted: false })).toBe(false);
  });

  test.each(["posted_draft", "waiting_pending_review"] as const)(
    "does not wait for a post that a person has to settle (%s)",
    (post) => {
      expect(undecided({ post })).toBe(false);
    },
  );

  test("does not wait while the review is off", () => {
    expect(undecided({ post: null }, { pullRequestReview: false })).toBe(false);
  });

  test("does not wait when the hand-off is decided", () => {
    expect(progress().handoffUndecided(REVIEW_RUN)).toBe(false);
  });

  // 呼ぶ側が受ける。ここで「待っていない」に変えると、読めないタスクが、続く材料で別の待ちになりうる。
  test("throws the error of a row that cannot be read", () => {
    const errors: unknown[] = [];
    const read = progress({
      handoff: null,
      undecidedThrows: true,
      onError: (error) => errors.push(error),
    });

    expect(() => read.handoffUndecided(REVIEW_RUN)).toThrow("invalid row");
    expect(errors).toEqual([]);
  });
});

describe("readWaitOf", () => {
  test("tells the same wait as waitOf", () => {
    const read = progress({ records: [record(0)] });

    expect([read.readWaitOf(REVIEW), read.waitOf(REVIEW)]).toEqual([
      "fix_queued",
      "fix_queued",
    ]);
  });

  test("tells nothing for a review that waits for nothing", () => {
    expect(progress({ handoff: null }).readWaitOf(REVIEW)).toBeNull();
  });

  test("throws the error of a row that cannot be read", () => {
    const errors: unknown[] = [];
    const read = progress({
      throws: true,
      onError: (error) => errors.push(error),
    });

    expect(() => read.readWaitOf(REVIEW)).toThrow("invalid row");
    expect(errors).toEqual([]);
  });

  test("throws the error of an invalid re-review row unless the caller takes it", () => {
    const error = new Error("Invalid fix re-review row");
    const taken: unknown[] = [];
    const read = progress({
      records: [record(0)],
      rereview: { kind: "invalid", error },
    });

    expect(() => read.readWaitOf(REVIEW)).toThrow(error);
    expect(read.readWaitOf(REVIEW, (each) => taken.push(each))).toBe(
      "fix_queued",
    );
    expect(taken).toEqual([error]);
  });
});

describe("waitingOf", () => {
  const ORIGIN = { id: "item", number: 1 };

  test("tells the origin item while the hand-off waits", () => {
    const waiting = progress({
      handoff: null,
      undecided: { post: null },
    }).waitingOf(REVIEW);

    expect(waiting).toEqual({ wait: "handoff_pending", origin: ORIGIN });
  });

  test("tells the origin item while a queued fix waits", () => {
    const waiting = progress({ records: [record(0)] }).waitingOf(REVIEW);

    expect(waiting).toEqual({ wait: "fix_queued", origin: ORIGIN });
  });

  test("tells the origin item while the fix runs", () => {
    const records = [
      record(0),
      record(1, {
        request: "started",
        fixRun: { result: "running", pushed: false },
      }),
    ];

    expect(progress({ records }).waitingOf(REVIEW)).toEqual({
      wait: "fix_running",
      origin: ORIGIN,
    });
  });

  test("tells the origin item while the usage limit holds the fix", () => {
    const waiting = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
      idle: "usage_limited",
    }).waitingOf(REVIEW);

    expect(waiting).toEqual({ wait: "fix_usage_limit", origin: ORIGIN });
  });

  test("tells the origin item while the usage threshold holds the fix", () => {
    const waiting = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
      idle: "usage_threshold",
    }).waitingOf(REVIEW);

    expect(waiting).toEqual({ wait: "fix_usage_threshold", origin: ORIGIN });
  });

  test("tells the item whose fix runs, not the item whose fix is queued", () => {
    const records = [
      { ...record(0), workItemId: "queued-origin" },
      {
        ...record(1, {
          request: "started",
          fixRun: { result: "running", pushed: false },
        }),
        workItemId: "running-origin",
      },
    ];
    const waiting = progress({
      records,
      originNumbers: { "queued-origin": 124, "running-origin": 125 },
    }).waitingOf(REVIEW);

    expect(waiting).toEqual({
      wait: "fix_running",
      origin: { id: "running-origin", number: 125 },
    });
  });

  test("fails the test when a record names an item without a number", () => {
    const records = [{ ...record(0), workItemId: "misspelled-origin" }];
    const waiting = progress({
      records,
      originNumbers: { "queued-origin": 124 },
    });

    expect(() => waiting.waitingOf(REVIEW)).toThrow(
      "no origin number for misspelled-origin",
    );
  });

  test("tells no origin item while the re-review waits", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "succeeded", pushed: true },
        reply: { kind: "fix", body: "Fixed." },
      }),
    ];
    const waiting = progress({
      records,
      rereview: { kind: "pending" },
    }).waitingOf(REVIEW);

    expect(waiting).toEqual({ wait: "rereview_pending", origin: null });
  });

  test("tells nothing when the review waits for nothing", () => {
    expect(progress({ handoff: null }).waitingOf(REVIEW)).toBeNull();
  });

  test("tells nothing when a row cannot be read", () => {
    expect(progress({ throws: true }).waitingOf(REVIEW)).toBeNull();
  });
});
