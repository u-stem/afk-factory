import { describe, expect, test } from "bun:test";

import { createReviewResolutionHold } from "@/server/application/review-resolution-hold";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { ReviewPostState } from "@/server/domain/review-post";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const AT = new Date("2026-12-10T09:00:00.000Z");
const HEAD = "a".repeat(40);
const ORIGIN = {
  workItemId: "origin",
  repository: "acme/blog",
  repositoryId: "R_1",
  prNumber: 7,
};

function item(
  id: string,
  status: WorkItemStatus,
  kind: WorkItem["kind"],
): WorkItem {
  return {
    id,
    source: "ui",
    number: 1,
    title: "Item",
    kind,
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
  ranPrCode: true,
  previous: null,
  unstructured: false,
  truncated: false,
};

type Options = {
  /** レビューのタスクの状態。新しいものを先頭にする。省くと、確認待ちが1つ。 */
  readonly reviews?: readonly WorkItemStatus[];
  /** いちばん新しい実行の判断が、もう書かれているか。 */
  readonly decided?: boolean;
  readonly post?: ReviewPostState | null;
  readonly findings?: ReviewReport["findings"];
  /** レビューが終わってからの時間(ミリ秒)。 */
  readonly ageMs?: number;
  readonly settings?: Partial<FactorySettings>;
  readonly withoutRun?: boolean;
  /** タスクを引けない、タスクの ID。 */
  readonly missing?: string;
  readonly throws?: boolean;
  readonly prNumber?: null;
};

function setUp(options: Options = {}) {
  const errors: unknown[] = [];
  const reviews = (options.reviews ?? ["reported"]).map((status, index) =>
    item(`review-${index}`, status, "review"),
  );
  const origin = item("origin", "in_review", "feature");
  const hold = createReviewResolutionHold({
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: true,
        pullRequestReviewPosting: true,
        reviewFindingFix: true,
        ...options.settings,
      }),
    },
    workItems: {
      findById: (id) =>
        id === options.missing
          ? undefined
          : [origin, ...reviews].find((found) => found.id === id),
    },
    origins: {
      reviewItemsOf: () => ({ items: reviews, verified: true }),
      originForHandoff: () => ({
        item: origin,
        originRunId: "run-origin",
        verified: true,
        current: true,
      }),
    },
    runs: {
      lastPushedSha: () => HEAD,
      listLatest: ([id]) =>
        new Map(
          options.withoutRun === true || id === undefined
            ? []
            : [[id, { id: `run-of-${id}` }]],
        ),
    },
    handoffs: {
      findUndecided: (runId) => {
        if (options.throws === true) throw new Error("invalid row");
        if (options.decided === true) return undefined;
        return {
          runId,
          reviewItemId: runId.slice("run-of-".length),
          pullRequest: {
            id: "PR_1",
            repository: "acme/blog",
            repositoryId: "R_1",
            number: 7,
            url: "https://github.com/acme/blog/pull/7",
          },
          report: { ...REPORT, findings: options.findings ?? REPORT.findings },
          findingCount: 1,
          trusted: true,
          allowedMode: "executing",
          post: options.post === undefined ? "posted" : options.post,
          postRequested: false,
          finishedAt: new Date(AT.getTime() - (options.ageMs ?? 0)),
          rounds: 0,
        };
      },
    },
    pullRequests: { findByWorkItem: () => undefined },
    clock: { now: () => AT },
    onError: (error) => {
      errors.push(error);
    },
  });
  const holds = () =>
    hold(options.prNumber === null ? { ...ORIGIN, prNumber: null } : ORIGIN);
  return { holds, errors };
}

describe("createReviewResolutionHold", () => {
  test.each<[string, Options]>([
    ["the review runs", { reviews: ["running"] }],
    ["an older review runs", { reviews: ["done", "running"] }],
    ["the findings can be handed off", {}],
    ["the review is not posted yet", { post: null }],
    ["the draft of the review waits for a person", { post: "posted_draft" }],
    [
      "a pending review of a person blocks the post",
      { post: "waiting_pending_review" },
    ],
    [
      "the review runs, although the findings are not fixed automatically",
      { reviews: ["running"], settings: { reviewFindingFix: false } },
    ],
  ])("holds the resolution while %s", (_case, options) => {
    expect(setUp(options).holds()).toBe(true);
  });

  test.each<[string, Options]>([
    ["there is no review", { reviews: [] }],
    ["the review waits for the CI or its turn", { reviews: ["todo"] }],
    ["the review is paused", { reviews: ["paused"] }],
    ["the review is done", { reviews: ["done"] }],
    ["the handoff is decided", { decided: true }],
    ["the report has no finding", { findings: [] }],
    [
      "the findings are not fixed automatically",
      { settings: { reviewFindingFix: false } },
    ],
    [
      "the draft is older than the window of the handoff",
      { post: "posted_draft", ageMs: POST_WINDOW_MS + 1 },
    ],
    [
      "the review of pull requests is off",
      { reviews: ["running"], settings: { pullRequestReview: false } },
    ],
    ["the review has no run", { withoutRun: true }],
    ["the review item is gone", { missing: "review-0" }],
    ["the origin item is gone", { missing: "origin" }],
    ["the run made no pull request", { reviews: ["running"], prNumber: null }],
  ])("does not hold the resolution when %s", (_case, options) => {
    expect(setUp(options).holds()).toBe(false);
  });

  test("still holds exactly at the end of the window of the handoff", () => {
    expect(setUp({ post: "posted_draft", ageMs: POST_WINDOW_MS }).holds()).toBe(
      true,
    );
  });

  test("does not hold for a record that is not valid, and reports it", () => {
    const { holds, errors } = setUp({ throws: true });

    expect([holds(), errors]).toEqual([false, [new Error("invalid row")]]);
  });
});
