import { describe, expect, test } from "bun:test";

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
const REVIEW_RUN = "run-review";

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
      title: "T",
      body: "B",
      checked: [],
    },
  ],
  unverified: [],
  checked: [],
  ciFailed: false,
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

// 番号の表から、元の項目を作る。表にない ID は、記録の書き損じなので、例外にする。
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
    /** 元の項目が消えている。 */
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
     * 元の項目の ID ごとの番号。渡すと、元の項目は、引いた ID とその番号を持つ。
     *
     * 渡したときは、`onError` を省くと、受けた例外を投げ直す。本体が例外を捕まえて null にするので、ID の書き損じを、テストの失敗として出すため。
     */
    readonly originNumbers?: Readonly<Record<string, number>>;
    readonly idle?:
      "auto_run_off" | "usage_limited" | "usage_threshold" | undefined;
    /** 元の項目の PR の、レビューの項目。新しいものを先頭にする。省くと、ない。 */
    readonly reviews?: readonly WorkItem[];
    /** レビューの項目が、再レビューを待っている。 */
    readonly reviewAgain?: boolean;
    /** レビューの項目に、実行がない。 */
    readonly reviewWithoutRun?: boolean;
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
    pullRequests: {
      findByWorkItem: () =>
        options.reviewAgain === true
          ? {
              id: "PR_1",
              repository: "acme/blog",
              repositoryId: "R_1",
              number: 7,
              url: "https://github.com/acme/blog/pull/7",
              headShaAtLabel: null,
              superseded: false,
              rereviewPending: "fix",
              relabelKept: false,
            }
          : undefined,
    },
    origins: {
      reviewItemsOf: () => ({ items: options.reviews ?? [], verified: true }),
      originForHandoff: () => ({
        item: workItem(undecided?.originStatus ?? "in_review"),
        originRunId: "run-origin",
        verified: true,
        current: true,
      }),
    },
    runs: {
      lastPushedSha: () => HEAD,
      // 渡された ID の実行だけを返す。別の ID で引く誤りを、テストの失敗として出すため。
      listLatest: (ids) =>
        new Map(
          options.reviewWithoutRun === true
            ? []
            : ids
                .filter((id) => id === "review")
                .map((id) => [id, { id: REVIEW_RUN }] as const),
        ),
    },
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
    automatedIdle: () => options.idle,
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

  test("hands an error to onError and does not wait", () => {
    const errors: unknown[] = [];
    const read = progress({
      handoff: null,
      undecidedThrows: true,
      onError: (error) => errors.push(error),
    });

    expect(read.handoffUndecided(REVIEW_RUN)).toBe(false);
    expect(errors).toHaveLength(1);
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

// ファクトリーが作った PR の項目と、その最後の実行。
const PULL_REQUEST_ITEM = {
  item: { id: "origin", status: "in_review", effectiveProductId: null },
  run: { repository: "acme/blog", repositoryId: "R_1", prNumber: 7 },
  conflicting: false,
  startBlockerOf: () => null,
} as const;

function reviewItem(status: WorkItemStatus): WorkItem {
  return { ...workItem(status), id: "review", number: 125, kind: "review" };
}

describe("reviewResultWaitOf", () => {
  test("waits while the review runs, and tells its number", () => {
    const wait = progress({
      reviews: [reviewItem("running")],
    }).reviewResultWaitOf(PULL_REQUEST_ITEM);

    expect(wait).toEqual({ stage: "reviewing", reviewNumber: 125 });
  });

  test("reads only the newest review", () => {
    const wait = progress({
      reviews: [reviewItem("done"), reviewItem("running")],
    }).reviewResultWaitOf(PULL_REQUEST_ITEM);

    expect(wait).toBeNull();
  });

  test("does not wait when the pull request has no review", () => {
    const wait = progress().reviewResultWaitOf(PULL_REQUEST_ITEM);

    expect(wait).toBeNull();
  });

  test("does not wait for an item that is not in review", () => {
    const wait = progress({
      reviews: [reviewItem("running")],
    }).reviewResultWaitOf({
      ...PULL_REQUEST_ITEM,
      item: { ...PULL_REQUEST_ITEM.item, status: "failed" },
    });

    expect(wait).toBeNull();
  });

  test("does not wait while the pull request conflicts", () => {
    const wait = progress({
      reviews: [reviewItem("running")],
    }).reviewResultWaitOf({ ...PULL_REQUEST_ITEM, conflicting: true });

    expect(wait).toBeNull();
  });

  test.each([
    null,
    { repository: "acme/blog", repositoryId: "R_1", prNumber: null },
  ])("does not wait without a pull request (%p)", (run) => {
    const wait = progress({
      reviews: [reviewItem("running")],
    }).reviewResultWaitOf({ ...PULL_REQUEST_ITEM, run });

    expect(wait).toBeNull();
  });

  test.each([
    ["no blocker", null, undefined],
    ["CI that is running", "ci_running", undefined],
    ["the writers of the repository", "repository_busy", undefined],
    ["the work on the pull request", "pull_request_busy", undefined],
    ["the usage threshold", null, "usage_threshold"],
    ["the usage limit", null, "usage_limited"],
  ] as const)("waits for a queued review behind %s", (_, blocker, idle) => {
    const wait = progress({
      reviews: [reviewItem("todo")],
      idle,
    }).reviewResultWaitOf({
      ...PULL_REQUEST_ITEM,
      startBlockerOf: () => blocker,
    });

    expect(wait?.stage).toBe("review_queued");
  });

  test.each([
    ["auto run that is off", null, "auto_run_off"],
    ["a start time that has not come", "scheduled", undefined],
    ["a missing config file", "missing_config", undefined],
    ["a repository that cannot be used", "no_push", undefined],
  ] as const)(
    "does not wait for a queued review behind %s",
    (_, blocker, idle) => {
      const wait = progress({
        reviews: [reviewItem("todo")],
        idle,
      }).reviewResultWaitOf({
        ...PULL_REQUEST_ITEM,
        startBlockerOf: () => blocker,
      });

      expect(wait).toBeNull();
    },
  );

  test("tells a queued review that reviews again", () => {
    const wait = progress({
      reviews: [reviewItem("todo")],
      reviewAgain: true,
    }).reviewResultWaitOf(PULL_REQUEST_ITEM);

    expect(wait?.stage).toBe("rereview_pending");
  });

  test("tells what a reported review waits for", () => {
    const wait = progress({
      reviews: [reviewItem("reported")],
      records: [record(0)],
      queued: queuedRequest("review_finding"),
    }).reviewResultWaitOf(PULL_REQUEST_ITEM);

    expect(wait?.stage).toBe("fix_queued");
  });

  test("does not wait for a reported review that has no run", () => {
    const wait = progress({
      reviews: [reviewItem("reported")],
      records: [record(0)],
      reviewWithoutRun: true,
    }).reviewResultWaitOf(PULL_REQUEST_ITEM);

    expect(wait).toBeNull();
  });

  test("does not wait for a reported review that waits for nothing", () => {
    const wait = progress({
      reviews: [reviewItem("reported")],
      handoff: null,
    }).reviewResultWaitOf(PULL_REQUEST_ITEM);

    expect(wait).toBeNull();
  });

  test("does not wait when the records cannot be read, and reports the error", () => {
    const errors: unknown[] = [];
    const wait = progress({
      reviews: [reviewItem("reported")],
      throws: true,
      onError: (error) => errors.push(error),
    }).reviewResultWaitOf(PULL_REQUEST_ITEM);

    expect({ wait, errors: errors.length }).toEqual({ wait: null, errors: 1 });
  });

  test("does not wait when the blocker cannot be decided", () => {
    const errors: unknown[] = [];
    const wait = progress({
      reviews: [reviewItem("todo")],
      onError: (error) => errors.push(error),
    }).reviewResultWaitOf({
      ...PULL_REQUEST_ITEM,
      startBlockerOf: () => {
        throw new Error("invalid row");
      },
    });

    expect({ wait, errors: errors.length }).toEqual({ wait: null, errors: 1 });
  });
});
