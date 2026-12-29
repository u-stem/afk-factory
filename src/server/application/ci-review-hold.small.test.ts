import { expect, test } from "bun:test";

import {
  createCiReviewHold,
  createQueuedReviewHold,
  createQueuedStartHold,
} from "@/server/application/ci-review-hold";
import type { Run } from "@/server/application/ports/run-repository";
import { createRunFixture } from "@/server/application/run-fixture.test-support";
import { CI_REVIEW_GRACE_MS } from "@/server/domain/ci-failure-cause";
import type { CiRepairFacts } from "@/server/domain/ci-repair";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { ReviewFinding } from "@/server/domain/pull-request-review";
import type { PullRequestWait } from "@/server/domain/pull-request-wait";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-20T00:00:00.000Z");
const HEAD = "a".repeat(40);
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
const runOf = createRunFixture(NOW);
const ORIGIN = runOf({
  id: "run-1",
  workItemId: "item-1",
  prNumber: 7,
  autoReviewReasons: ["many_lines"],
  finishedAt: NOW,
});

type Options = {
  readonly origin?: Partial<Run>;
  /** レビューの待ちと、それを解く側。省くと、待ちがない。 */
  readonly waiting?: PullRequestWait["actor"];
  readonly held?: boolean;
  /** ファクトリーが、指摘を渡すかを決めるのを待つ、レビューの実行の ID。 */
  readonly undecided?: string;
  readonly reviewStatus?: WorkItem["status"];
  readonly reviewOn?: boolean;
  /** レビューのタスクごとの、実行。省くと、レビューのタスクがない。 */
  readonly reviews?: readonly (readonly Run[])[];
  readonly elapsedMs?: number;
  readonly unreadable?: boolean;
};

function holdOf(options: Options = {}) {
  const errors: unknown[] = [];
  const reviews = options.reviews ?? [];
  const hold = createCiReviewHold({
    waits: {
      reviewWaitOf: () => {
        if (options.unreadable === true) throw new Error("invalid row");
        return options.waiting === undefined
          ? null
          : { reason: "review_queued", cause: null, actor: options.waiting };
      },
    },
    reviewHold: () => options.held ?? false,
    findingFixes: {
      handoffUndecided: (id) => id === options.undecided,
    },
    reviewLinks: {
      reviewItemsOf: () => ({
        items: reviews.map((_, index) => ({
          ...ITEM,
          id: `review-${index}`,
          kind: "review" as const,
          status: options.reviewStatus ?? "reported",
        })),
        verified: true,
      }),
    },
    runs: {
      listByWorkItem: (id) => reviews[Number(id.replace("review-", ""))] ?? [],
    },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: options.reviewOn ?? true,
      }),
    },
    clock: { now: () => new Date(NOW.getTime() + (options.elapsedMs ?? 0)) },
    onError: (error) => {
      errors.push(error);
    },
  });
  return {
    answer: hold(ITEM, { ...ORIGIN, ...options.origin }, HEAD),
    errors,
  };
}

const FINDING: ReviewFinding = {
  path: null,
  line: null,
  label: "must",
  depth: null,
  aspect: null,
  title: "The test fails",
  body: "Fix it.",
  checked: [],
};

// 指摘の数だけが違う報告。
function reported(headSha: string, findings: number): Run {
  return runOf({
    reviewReport: {
      outcome: "reviewed",
      stopReason: null,
      summary: "",
      findings: Array.from({ length: findings }, () => FINDING),
      unverified: [],
      checked: [],
      ciFailed: true,
      aspects: null,
      headSha,
      mode: "read_only",
      executed: false,
      ranPrCode: null,
      previous: null,
      unstructured: false,
      truncated: false,
    },
  });
}

test.each<[string, Options, CiRepairFacts["review"]]>([
  ["the review waits for the factory", { waiting: "factory" }, "pending"],
  ["the review waits for a person", { waiting: "person" }, "needs_person"],
  [
    "the factory decides on the findings",
    {
      held: true,
      undecided: "older",
      reviews: [[reported(HEAD, 0)], [runOf({ id: "older" })]],
    },
    "pending",
  ],
  [
    "an older review runs",
    { held: true, reviewStatus: "running", reviews: [[runOf()]] },
    "pending",
  ],
  [
    "a person has to send the review",
    { held: true, reviews: [[reported(HEAD, 1)], []] },
    "unsent",
  ],
  ["the asked review has no item yet", {}, "pending"],
  ["no review came in time", { elapsedMs: CI_REVIEW_GRACE_MS }, "settled"],
  ["no review was asked", { origin: { autoReviewReasons: [] } }, "settled"],
  [
    "the review was not judged",
    { origin: { autoReviewReasons: null } },
    "settled",
  ],
  ["the reviews are off", { reviewOn: false }, "settled"],
  ["the run has no pull request", { origin: { prNumber: null } }, "settled"],
  ["the review found nothing", { reviews: [[reported(HEAD, 0)]] }, "settled"],
  ["the review has no report", { reviews: [[runOf()]] }, "settled"],
  [
    "the review read an older head",
    { reviews: [[reported("b".repeat(40), 1)]] },
    "settled",
  ],
  [
    "a review of this head left a finding",
    { reviews: [[reported(HEAD, 0)], [reported(HEAD, 1)]] },
    "not_fixed",
  ],
  [
    "a newer report has no finding",
    { reviews: [[reported(HEAD, 0), reported(HEAD, 1)]] },
    "settled",
  ],
  [
    "a report cannot be read",
    {
      reviews: [[reported(HEAD, 1)], [runOf({ reviewReportUnreadable: true })]],
    },
    "unreadable",
  ],
])("answers when %s", (_name, options, expected) => {
  expect(holdOf(options)).toEqual({ answer: expected, errors: [] });
});

test("does not take a broken record for a settled review", () => {
  const { answer, errors } = holdOf({ unreadable: true });

  expect(answer).toBe("unreadable");
  expect(errors).toHaveLength(1);
});

// 並んでいる依頼を待たせるかの答えと、CI の修正の前の確かめに渡した先頭。
function queuedHold(options: {
  readonly forCi: boolean;
  readonly reviewHold?: boolean;
  readonly review?: CiRepairFacts["review"];
  readonly itemGone?: boolean;
  readonly pushedSha?: string;
}) {
  const heads: string[] = [];
  const hold = createQueuedReviewHold({
    reviewHold: () => options.reviewHold ?? false,
    ciReviewHold: (_item, _origin, headSha) => {
      heads.push(headSha);
      return options.review ?? "settled";
    },
    workItems: {
      findById: () => (options.itemGone === true ? undefined : ITEM),
    },
    runs: { lastPushedSha: () => options.pushedSha ?? null },
  });
  return { held: hold(ORIGIN, options.forCi), heads };
}

test.each([true, false])(
  "holds a conflict resolution as the review does (%p)",
  (reviewHold) => {
    expect(queuedHold({ forCi: false, reviewHold, review: "pending" })).toEqual(
      { held: reviewHold, heads: [] },
    );
  },
);

test.each<[NonNullable<CiRepairFacts["review"]>, boolean]>([
  ["settled", false],
  ["pending", true],
  ["unsent", true],
  ["needs_person", true],
  ["not_fixed", true],
  ["unreadable", true],
])("holds a fix of the CI while the review is %s", (review, held) => {
  expect(queuedHold({ forCi: true, review, pushedSha: HEAD })).toEqual({
    held,
    heads: [HEAD],
  });
});

test("asks with no head when no push is recorded", () => {
  expect(queuedHold({ forCi: true }).heads).toEqual([""]);
});

test("does not hold a fix of an item that is gone", () => {
  expect(
    queuedHold({ forCi: true, itemGone: true, review: "pending" }),
  ).toEqual({ held: false, heads: [] });
});

test.each<[string, boolean, number, boolean, boolean]>([
  ["a fix of the CI while the reads are held back", true, 1, false, true],
  ["a fix of the CI once the reads go on", true, 0, false, false],
  ["a fix of the CI that waits for a review", true, 0, true, true],
  [
    "a conflict resolution while the reads are held back",
    false,
    1,
    false,
    false,
  ],
])("answers for %s", (_name, forCi, laterMs, reviewHold, held) => {
  const hold = createQueuedStartHold({
    reviewHold: () => reviewHold,
    backoff: { untilMs: () => NOW.getTime() + laterMs },
    clock: { now: () => NOW },
  });

  expect(hold(ORIGIN, forCi)).toBe(held);
});
