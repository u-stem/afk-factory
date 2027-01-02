import { describe, expect, test } from "bun:test";

import { createCleanReviewCompletion } from "@/server/application/complete-clean-review";
import type { PullRequestTarget } from "@/server/application/ports/pull-request-intake-store";
import type { ReviewPostView } from "@/server/application/ports/review-post-store";
import type { Run } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { FindingFixWait } from "@/server/domain/finding-fix-status";
import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import type {
  FindingLabel,
  ReviewFinding,
  ReviewReport,
} from "@/server/domain/pull-request-review";
import {
  type ReviewPost,
  type ReviewPostState,
} from "@/server/domain/review-post";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-14T09:00:00.000Z");
const HEAD = "a".repeat(40);

const ITEM: WorkItem = {
  id: "item-1",
  source: "github_pull_request",
  number: 1,
  title: "acme/blog#1 のレビュー",
  kind: "review",
  description: "",
  productId: "p1",
  effectiveProductId: "p1",
  repository: null,
  position: 0,
  status: "reported",
  createdAt: NOW,
  updatedAt: NOW,
};

const FINDING: ReviewFinding = {
  path: "src/cache.ts",
  line: 12,
  label: "imo",
  depth: null,
  aspect: null,
  title: "Reads twice",
  body: "The second read can be stale.",
  checked: [],
};

function report(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "Nothing to fix.",
    findings: [],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: HEAD,
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
    ...overrides,
  };
}

function run(overrides: Partial<Run> = {}): Run {
  return {
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-1",
    attempt: 1,
    repository: "acme/blog",
    branch: "chore/afk-1",
    startedAt: NOW,
    startSha: null,
    phase: "reporting",
    fixCount: 0,
    result: "succeeded",
    failureKind: null,
    failureDetail: null,
    failedCheck: null,
    finishedAt: NOW,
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
    targetSha: null,
    conflictHeadSha: null,
    placeKind: null,
    report: null,
    reportUnreadable: false,
    reviewReport: report(),
    reviewReportUnreadable: false,
    changeSummary: null,
    autoReviewReasons: null,
    ...overrides,
  };
}

function postOf(
  state: ReviewPostState,
  extra: Pick<Options, "postReason" | "headMoved"> = {},
): ReviewPost {
  return {
    state,
    reason: extra.postReason ?? null,
    attempts: 1,
    url: null,
    draft: state === "posted_draft",
    headMoved: "headMoved" in extra ? (extra.headMoved ?? null) : false,
    status: null,
    updatedAt: NOW,
  };
}

function viewOf(post: ReviewPost | null): ReviewPostView {
  return {
    post,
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
    trigger: "label",
    followsHeadSha: null,
    replyStreak: 0,
    lineComments: null,
    requested: false,
    requestedEntry: null,
  };
}

const TARGET: PullRequestTarget = {
  id: "PR_1",
  repository: "acme/blog",
  repositoryId: "R_1",
  number: 1,
  url: "https://github.com/acme/blog/pull/1",
  headShaAtLabel: HEAD,
  superseded: false,
  rereviewPending: null,
  relabelKept: false,
};

type Options = {
  readonly item?: WorkItem | undefined;
  readonly runs?: readonly Run[];
  /** 実行 `run-1` の投稿の状態。省くと送った(`posted`)。null は、投稿の記録がない。 */
  readonly post?: ReviewPostState | null;
  /** 投稿の理由。省くと理由なし。 */
  readonly postReason?: ReviewPost["reason"];
  /** 投稿の記録の、先頭が動いたか。省くと、動いていない(false)。 */
  readonly headMoved?: boolean | null;
  /** 実行ごとの投稿の状態。渡した実行の分は、`post` より優先する。 */
  readonly postsOf?: Readonly<Record<string, ReviewPostState | null>>;
  /** 今の時刻。省くと `NOW`。 */
  readonly now?: Date;
  readonly target?: PullRequestTarget | undefined;
  readonly wait?: FindingFixWait | null;
  readonly settings?: Partial<FactorySettings>;
  readonly finished?: boolean;
  readonly throws?: boolean;
};

function setUp(options: Options = {}) {
  const finishes: {
    id: string;
    from: string;
    to: string;
    change: StatusChange;
  }[] = [];
  const logs: string[] = [];
  const errors: unknown[] = [];
  const post = "post" in options ? options.post : "posted";
  const completion = createCleanReviewCompletion({
    workItems: {
      findById: () => {
        if (options.throws === true) throw new Error("boom");
        return "item" in options ? options.item : ITEM;
      },
      finish: (id, from, to, change) => {
        finishes.push({ id, from, to, change });
        return options.finished ?? true;
      },
    },
    runs: { listByWorkItem: () => options.runs ?? [run()] },
    pullRequests: {
      findByWorkItem: () => ("target" in options ? options.target : TARGET),
    },
    posts: {
      listByWorkItem: () =>
        new Map(
          Object.entries({ "run-1": post, ...options.postsOf }).map(
            ([runId, state]) => [
              runId,
              viewOf(
                state === null || state === undefined
                  ? null
                  : postOf(state, options),
              ),
            ],
          ),
        ),
    },
    findingFixes: { waitOf: () => options.wait ?? null },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: true,
        pullRequestReviewPosting: true,
        ...options.settings,
      }),
    },
    clock: { now: () => options.now ?? NOW },
    log: (message) => logs.push(message),
    onError: (error) => errors.push(error),
  });
  return { completion, finishes, logs, errors };
}

describe("complete", () => {
  test("finishes a clean review that reached GitHub, as the factory, with the reason review_clean", () => {
    const { completion, finishes } = setUp();

    completion.complete("item-1");

    expect(finishes).toEqual([
      {
        id: "item-1",
        from: "reported",
        to: "done",
        change: {
          at: NOW,
          actor: "factory",
          reason: "review_clean",
          runId: "run-1",
        },
      },
    ]);
  });

  test("finishes a review that found nothing although it lists things it could not check", () => {
    const { completion, finishes } = setUp({
      runs: [run({ reviewReport: report({ unverified: ["The build."] }) })],
    });

    completion.complete("item-1");

    expect(finishes).toHaveLength(1);
  });

  test("logs that it finished the item", () => {
    const { completion, logs } = setUp();

    completion.complete("item-1");

    expect(logs).toEqual([
      "Finished the review item item-1 by itself: the review found nothing",
    ]);
  });

  test.each<[string, Options]>([
    [
      "a report with a finding",
      { runs: [run({ reviewReport: report({ findings: [FINDING] }) })] },
    ],
    [
      "a report that left something out",
      { runs: [run({ reviewReport: report({ truncated: true }) })] },
    ],
    [
      "a report that has no structure",
      { runs: [run({ reviewReport: report({ unstructured: true }) })] },
    ],
    [
      "a report that stopped before running the code",
      {
        runs: [
          run({
            reviewReport: report({
              outcome: "stopped",
              stopReason: "Unsafe to run.",
            }),
          }),
        ],
      },
    ],
    ["a run without a report", { runs: [run({ reviewReport: null })] }],
    ["a run that failed", { runs: [run({ result: "failed" })] }],
    ["a review without any run", { runs: [] }],
    ["a review that is not waiting", { item: { ...ITEM, status: "done" } }],
    ["an item that is gone", { item: undefined }],
    ["a post that is a draft", { post: "posted_draft" }],
    ["a post that was held", { post: "held" }],
    ["a post that was skipped", { post: "skipped" }],
    ["a post that failed", { post: "failed" }],
    ["a post that is not written yet", { post: "posting" }],
    [
      "a post that waits for a pending review",
      { post: "waiting_pending_review" },
    ],
    ["a post that is discarded", { post: "discarded" }],
    ["a post that is unknown", { post: "unknown" }],
    ["a review without a post record", { post: null }],
    ["a relabel that is kept", { target: { ...TARGET, relabelKept: true } }],
    [
      "a re-review that is pending",
      { target: { ...TARGET, rereviewPending: "reply" } },
    ],
    ["findings that are being fixed", { wait: "fix_running" }],
    ["a post written after the head had moved", { headMoved: true }],
    [
      "a post that does not say whether the head had moved",
      { headMoved: null },
    ],
    [
      "an older run that was posted while the newest run has no post",
      {
        runs: [run({ id: "run-2" }), run({ id: "run-1" })],
        postsOf: { "run-1": "posted", "run-2": null },
      },
    ],
  ])("does not finish %s", (_case, options) => {
    const { completion, finishes } = setUp(options);

    completion.complete("item-1");

    expect(finishes).toEqual([]);
  });

  // 指摘を渡した回数が2以上の再レビューの、MUST のない指摘は、修正に渡さない(`minor_only`)。回数が1の再レビューの、質問だけの指摘も渡さない(`questions_only`)。渡さない指摘を持つレビューは、人の確認に残す。
  test.each<FindingLabel>(["imo", "nits", "q"])(
    "keeps a review whose only %s finding was not handed to a fix",
    (label) => {
      const { completion, finishes } = setUp({
        runs: [
          run({ reviewReport: report({ findings: [{ ...FINDING, label }] }) }),
        ],
      });

      completion.complete("item-1");

      expect(finishes).toEqual([]);
    },
  );

  test("finishes a review of a pull request that has no record of its own", () => {
    const { completion, finishes } = setUp({ target: undefined });

    completion.complete("item-1");

    expect(finishes).toHaveLength(1);
  });

  test("says nothing when the item moved before it was written", () => {
    const { completion, logs } = setUp({ finished: false });

    completion.complete("item-1");

    expect(logs).toEqual([]);
  });

  test("keeps the item and hands the error over when something throws", () => {
    const { completion, finishes, errors } = setUp({ throws: true });

    completion.complete("item-1");

    expect([finishes, errors.length]).toEqual([[], 1]);
  });
});

describe("awaitsPost", () => {
  test.each<[string, Options]>([
    ["no post record", { post: null }],
    ["a post that is being written", { post: "posting" }],
    ["a post whose outcome is unknown", { post: "unknown" }],
  ])("is true for a clean review with %s", (_case, options) => {
    const { completion } = setUp(options);

    expect(completion.awaitsPost("item-1")).toBe(true);
  });

  test.each<[string, Options]>([
    ["a post that reached GitHub", { post: "posted" }],
    ["a draft post", { post: "posted_draft" }],
    ["a held post", { post: "held" }],
    ["a skipped post", { post: "skipped" }],
    ["a failed post", { post: "failed" }],
    ["a discarded post", { post: "discarded" }],
    [
      "a post that waits for a pending review",
      { post: "waiting_pending_review" },
    ],
  ])("is false for a clean review with %s", (_case, options) => {
    const { completion } = setUp({ ...options });

    expect(completion.awaitsPost("item-1")).toBe(false);
  });

  test("is true for a review that lists things it could not check while its post is pending", () => {
    const { completion } = setUp({
      post: "posting",
      runs: [run({ reviewReport: report({ unverified: ["The build."] }) })],
    });

    expect(completion.awaitsPost("item-1")).toBe(true);
  });

  test("is false for a post that stopped checking whether it was written", () => {
    const { completion } = setUp({
      post: "unknown",
      postReason: "unknown_expired",
    });

    expect(completion.awaitsPost("item-1")).toBe(false);
  });

  test("is true for a review without a record inside the window", () => {
    const { completion } = setUp({
      post: null,
      now: new Date(NOW.getTime() + POST_WINDOW_MS - 1),
    });

    expect(completion.awaitsPost("item-1")).toBe(true);
  });

  test.each<[string, Options]>([
    ["no post record", { post: null }],
    ["a post that is being written", { post: "posting" }],
    ["a post whose outcome is unknown", { post: "unknown" }],
  ])(
    "is false for a clean review with %s after the window",
    (_case, options) => {
      const { completion } = setUp({
        ...options,
        now: new Date(NOW.getTime() + POST_WINDOW_MS),
      });

      expect(completion.awaitsPost("item-1")).toBe(false);
    },
  );

  test("is false for a run that has no finish time", () => {
    const { completion } = setUp({
      post: null,
      runs: [run({ finishedAt: null })],
    });

    expect(completion.awaitsPost("item-1")).toBe(false);
  });

  test.each<[string, boolean | null]>([
    ["had moved", true],
    ["is not known", null],
  ])("is false for a post written when the head %s", (_case, headMoved) => {
    const { completion } = setUp({ post: "posting", headMoved });

    expect(completion.awaitsPost("item-1")).toBe(false);
  });

  test("is false while the posting is off", () => {
    const { completion } = setUp({
      post: null,
      settings: { pullRequestReviewPosting: false },
    });

    expect(completion.awaitsPost("item-1")).toBe(false);
  });

  test("is false while the review of pull requests is off", () => {
    const { completion } = setUp({
      post: null,
      settings: { pullRequestReview: false },
    });

    expect(completion.awaitsPost("item-1")).toBe(false);
  });

  test.each<[string, Partial<ReviewReport>]>([
    ["stopped", { outcome: "stopped", stopReason: "Unsafe to run." }],
    ["unstructured", { unstructured: true }],
    ["truncated", { truncated: true }],
  ])(
    "is false for a %s report without findings while its post is pending",
    (_case, overrides) => {
      const { completion } = setUp({
        post: "posting",
        runs: [run({ reviewReport: report(overrides) })],
      });

      expect(completion.awaitsPost("item-1")).toBe(false);
    },
  );

  test("is false for a review that has a finding", () => {
    const { completion } = setUp({
      post: null,
      runs: [run({ reviewReport: report({ findings: [FINDING] }) })],
    });

    expect(completion.awaitsPost("item-1")).toBe(false);
  });

  test("is false for a review that is waiting for a re-review", () => {
    const { completion } = setUp({
      post: null,
      target: { ...TARGET, relabelKept: true },
    });

    expect(completion.awaitsPost("item-1")).toBe(false);
  });

  test("is false and hands the error over when something throws", () => {
    const { completion, errors } = setUp({ post: null, throws: true });

    expect([completion.awaitsPost("item-1"), errors.length]).toEqual([
      false,
      1,
    ]);
  });
});

describe("postPending", () => {
  test.each<[string, Options]>([
    ["no post record", { post: null }],
    ["a post that is being written", { post: "posting" }],
    ["a post whose outcome is unknown", { post: "unknown" }],
    [
      "a pending post and a relabel that is kept",
      { post: null, target: { ...TARGET, relabelKept: true } },
    ],
    [
      "a pending post and findings that are being fixed",
      { post: null, wait: "fix_running" },
    ],
  ])("is true for a clean review with %s", (_case, options) => {
    const { completion } = setUp(options);

    expect(completion.postPending("item-1", options.runs ?? [run()])).toBe(
      true,
    );
  });

  test.each<[string, Options]>([
    ["a post that reached GitHub", { post: "posted" }],
    ["a draft post", { post: "posted_draft" }],
    ["a held post", { post: "held" }],
    ["a failed post", { post: "failed" }],
    [
      "a post that stopped checking whether it was written",
      { post: "unknown", postReason: "unknown_expired" },
    ],
    [
      "no post after the window",
      { post: null, now: new Date(NOW.getTime() + POST_WINDOW_MS) },
    ],
    [
      "no post while the posting is off",
      { post: null, settings: { pullRequestReviewPosting: false } },
    ],
    [
      "no post while the review of pull requests is off",
      { post: null, settings: { pullRequestReview: false } },
    ],
  ])("is false for a clean review with %s", (_case, options) => {
    const { completion } = setUp(options);

    expect(completion.postPending("item-1", options.runs ?? [run()])).toBe(
      false,
    );
  });

  test("judges the runs that the caller read, without reading them again", () => {
    // 保存先の実行は、指摘を持つ。読み直せば、待っていないと答える。
    const { completion } = setUp({
      post: null,
      runs: [run({ reviewReport: report({ findings: [FINDING] }) })],
    });

    expect(completion.postPending("item-1", [run()])).toBe(true);
  });

  // 呼ぶ側が受ける。ここで「待っていない」に変えると、読めないタスクが、続く材料で別の待ちになりうる。
  test("throws the error when something throws", () => {
    const { completion, errors } = setUp({ post: null, throws: true });

    expect(() => completion.postPending("item-1", [run()])).toThrow();
    expect(errors).toEqual([]);
  });
});
