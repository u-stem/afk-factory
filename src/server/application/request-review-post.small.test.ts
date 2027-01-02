import { describe, expect, test } from "bun:test";

import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { PullRequestSnapshot } from "@/server/application/ports/github-review-pull-requests";
import type { PostableReview } from "@/server/application/ports/review-post-store";
import { createRequestReviewPost } from "@/server/application/request-review-post";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { ReviewPost } from "@/server/domain/review-post";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-11T09:00:00.000Z");
const HEAD = "a".repeat(40);

const ITEM: WorkItem = {
  id: "item-1",
  source: "github_pull_request",
  number: 1,
  title: "acme/blog#7 のレビュー",
  kind: "review",
  description: "",
  productId: null,
  effectiveProductId: null,
  repository: null,
  position: 0,
  status: "reported",
  createdAt: NOW,
  updatedAt: NOW,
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
  headSha: HEAD,
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

const SKIPPED: ReviewPost = {
  state: "skipped",
  reason: "before_enabled",
  attempts: 0,
  url: null,
  draft: false,
  headMoved: null,
  status: null,
  updatedAt: NOW,
};

function review(overrides: Partial<PostableReview> = {}): PostableReview {
  return {
    reviewId: "review-1",
    runId: "run-1",
    workItemId: "item-1",
    pullRequestId: "PR_7",
    repository: "acme/blog",
    repositoryId: "R_1",
    number: 7,
    headSha: HEAD,
    viewerLogin: "me",
    mode: "read_only",
    draftPolicy: "others",
    unreadFiles: null,
    reads: {
      started: 1,
      audited: 1,
      reads: 1,
      matched: 1,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    },
    report: REPORT,
    previousFindings: null,
    startedAt: NOW,
    finishedAt: NOW,
    requestedAt: null,
    post: SKIPPED,
    postId: "post-1",
    ...overrides,
  };
}

function snapshot(
  overrides: Partial<PullRequestSnapshot> = {},
): PullRequestSnapshot {
  return {
    viewerId: "U_me",
    viewerLogin: "me",
    id: "PR_7",
    state: "open",
    authorId: "U_me",
    isCrossRepository: false,
    headSha: HEAD,
    baseRefName: "main",
    repositoryId: "R_1",
    repositoryName: "acme/blog",
    bodyEditedByOther: false,
    titleEditedByOther: false,
    labels: [],
    events: [],
    ...overrides,
  };
}

type Scene = {
  item: WorkItem | undefined;
  settings: Partial<FactorySettings>;
  review: PostableReview | undefined;
  /** PR を読んでいる間に、記録が動いた後の答え。 */
  reviewAfterRead: PostableReview | undefined | "same";
  pullRequest: GithubAnswer<PullRequestSnapshot | null>;
  written: "requested" | "already" | "not_requestable";
};

function setUp(overrides: Partial<Scene> = {}) {
  const scene: Scene = {
    item: ITEM,
    settings: { pullRequestReview: true, pullRequestReviewPosting: false },
    review: review(),
    reviewAfterRead: "same",
    pullRequest: { ok: true, value: snapshot() },
    written: "requested",
    ...overrides,
  };
  const calls: {
    reads: number;
    writes: string[];
    entries: string[];
    woken: number;
  } = {
    reads: 0,
    writes: [],
    entries: [],
    woken: 0,
  };
  const request = createRequestReviewPost({
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, ...scene.settings }),
    },
    workItems: { findById: () => scene.item },
    store: {
      findRequestable: () =>
        calls.reads > 0 && scene.reviewAfterRead !== "same"
          ? scene.reviewAfterRead
          : scene.review,
      requestPost: (reviewId, _at, entry) => {
        calls.writes.push(reviewId);
        calls.entries.push(entry);
        return scene.written;
      },
    },
    github: {
      readPullRequest: async () => {
        calls.reads += 1;
        return scene.pullRequest;
      },
    },
    clock: { now: () => NOW },
    onRequested: () => {
      calls.woken += 1;
    },
  });
  return { request, calls };
}

describe("createRequestReviewPost", () => {
  test("accepts the request for a review that was not posted", async () => {
    const { request } = setUp();

    expect(
      await request("item-1", { runId: "run-1", entry: "screen" }),
    ).toEqual({ ok: true });
  });

  test("writes the request for the review", async () => {
    const { request, calls } = setUp();

    await request("item-1", { runId: "run-1", entry: "screen" });

    expect(calls.writes).toEqual(["review-1"]);
  });

  test("writes the entry that asked", async () => {
    const { request, calls } = setUp();

    await request("item-1", { runId: "run-1", entry: "mcp" });

    expect(calls.entries).toEqual(["mcp"]);
  });

  test("wakes the round that writes the review", async () => {
    const { request, calls } = setUp();

    await request("item-1", { runId: "run-1", entry: "screen" });

    expect(calls.woken).toBe(1);
  });

  test("accepts a review that has no record while the posting is off", async () => {
    const { request, calls } = setUp({ review: review({ post: null }) });

    await request("item-1", { runId: "run-1", entry: "screen" });

    expect(calls.writes).toEqual(["review-1"]);
  });

  test("does not need the setting of the posting to be on", async () => {
    const { request } = setUp({
      settings: { pullRequestReview: true, pullRequestReviewPosting: true },
    });

    expect(
      await request("item-1", { runId: "run-1", entry: "screen" }),
    ).toEqual({ ok: true });
  });

  test("answers that there is no item", async () => {
    const { request } = setUp({ item: undefined });

    expect(
      await request("item-1", { runId: "run-1", entry: "screen" }),
    ).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each([
    ["an item that is not a review", { ...ITEM, kind: "feature" as const }],
    ["an item that was completed", { ...ITEM, status: "done" as const }],
    ["an item that waits to run", { ...ITEM, status: "todo" as const }],
  ])("refuses %s", async (_name, item) => {
    const { request, calls } = setUp({ item });

    expect([
      await request("item-1", { runId: "run-1", entry: "screen" }),
      calls.writes,
    ]).toEqual([
      {
        ok: false,
        reason: "not_postable",
      },
      [],
    ]);
  });

  test("refuses while the review of pull requests is off", async () => {
    const { request } = setUp({ settings: { pullRequestReview: false } });

    expect(
      await request("item-1", { runId: "run-1", entry: "screen" }),
    ).toEqual({
      ok: false,
      reason: "not_postable",
    });
  });

  test("refuses an item that has no review to post", async () => {
    const { request } = setUp({ review: undefined });

    expect(
      await request("item-1", { runId: "run-1", entry: "screen" }),
    ).toEqual({
      ok: false,
      reason: "not_postable",
    });
  });

  test("refuses a result that is not the newest one", async () => {
    const { request, calls } = setUp();

    expect([
      await request("item-1", { runId: "run-0", entry: "screen" }),
      calls.reads,
    ]).toEqual([{ ok: false, reason: "run_changed" }, 0]);
  });

  test.each([
    ["posted", { ...SKIPPED, state: "posted" as const, reason: null }],
    [
      "failed",
      { ...SKIPPED, state: "failed" as const, reason: "rejected" as const },
    ],
    [
      "held",
      { ...SKIPPED, state: "held" as const, reason: "leak_found" as const },
    ],
    [
      "skipped for a reason of the pull request",
      { ...SKIPPED, reason: "pull_request_closed" as const },
    ],
  ])("refuses a review that is %s", async (_name, post) => {
    const { request, calls } = setUp({ review: review({ post }) });

    expect([
      await request("item-1", { runId: "run-1", entry: "screen" }),
      calls.reads,
    ]).toEqual([{ ok: false, reason: "not_postable" }, 0]);
  });

  test("succeeds without writing when the request is there already", async () => {
    const { request, calls } = setUp({
      review: review({ post: null, requestedAt: NOW }),
    });

    expect([
      await request("item-1", { runId: "run-1", entry: "screen" }),
      [calls.reads, calls.writes],
    ]).toEqual([{ ok: true }, [0, []]]);
  });

  test("refuses a pull request whose head moved", async () => {
    const { request, calls } = setUp({
      pullRequest: { ok: true, value: snapshot({ headSha: "b".repeat(40) }) },
    });

    expect([
      await request("item-1", { runId: "run-1", entry: "screen" }),
      calls.writes,
    ]).toEqual([
      {
        ok: false,
        reason: "head_moved",
      },
      [],
    ]);
  });

  test.each(["closed", "merged"] as const)(
    "refuses a pull request that is %s",
    async (state) => {
      const { request } = setUp({
        pullRequest: { ok: true, value: snapshot({ state }) },
      });

      expect(
        await request("item-1", { runId: "run-1", entry: "screen" }),
      ).toEqual({
        ok: false,
        reason: "pull_request_not_open",
      });
    },
  );

  test("refuses a pull request that GitHub does not return", async () => {
    const { request } = setUp({ pullRequest: { ok: true, value: null } });

    expect(
      await request("item-1", { runId: "run-1", entry: "screen" }),
    ).toEqual({
      ok: false,
      reason: "pull_request_not_open",
    });
  });

  test("refuses when the pull request cannot be read, and writes nothing", async () => {
    const { request, calls } = setUp({
      pullRequest: { ok: false, failure: "gh_network" },
    });

    expect([
      await request("item-1", { runId: "run-1", entry: "screen" }),
      calls.writes,
    ]).toEqual([
      {
        ok: false,
        reason: "read_failed",
      },
      [],
    ]);
  });

  test("checks the record again after it read the pull request", async () => {
    const { request, calls } = setUp({
      reviewAfterRead: review({ post: { ...SKIPPED, state: "posted" } }),
    });

    expect([
      await request("item-1", { runId: "run-1", entry: "screen" }),
      calls.writes,
    ]).toEqual([
      {
        ok: false,
        reason: "not_postable",
      },
      [],
    ]);
  });

  test("succeeds without writing when another request came in while it read", async () => {
    const { request, calls } = setUp({
      reviewAfterRead: review({ post: null, requestedAt: NOW }),
    });

    expect([
      await request("item-1", { runId: "run-1", entry: "screen" }),
      calls.writes,
    ]).toEqual([{ ok: true }, []]);
  });

  test("does not wake the round for a request that was there already", async () => {
    const { request, calls } = setUp({ written: "already" });

    await request("item-1", { runId: "run-1", entry: "screen" });

    expect(calls.woken).toBe(0);
  });

  test("answers a conflict when the store refuses the write", async () => {
    const { request } = setUp({ written: "not_requestable" });

    expect(
      await request("item-1", { runId: "run-1", entry: "screen" }),
    ).toEqual({
      ok: false,
      reason: "conflict",
    });
  });
});
