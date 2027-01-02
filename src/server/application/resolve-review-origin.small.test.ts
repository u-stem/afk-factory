import { describe, expect, test } from "bun:test";

import type { IssueLocation } from "@/server/application/ports/issue-intake-store";
import type {
  PullRequestTarget,
  ReviewItemOfPullRequest,
} from "@/server/application/ports/pull-request-intake-store";
import type {
  PullRequestCreation,
  Run,
} from "@/server/application/ports/run-repository";
import { createResolveReviewOrigin } from "@/server/application/resolve-review-origin";
import type { Product } from "@/server/domain/product";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { WorkItem } from "@/server/domain/work-item";

const AT = new Date("2026-12-01T09:00:00.000Z");

const ORIGIN: WorkItem = {
  id: "origin",
  source: "ui",
  number: 18,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: "product-a",
  effectiveProductId: "product-a",
  repository: null,
  status: "in_review",
  position: 0,
  createdAt: AT,
  updatedAt: AT,
};

const REVIEW: WorkItem = {
  ...ORIGIN,
  id: "review",
  number: 21,
  kind: "review",
  source: "github_pull_request",
  status: "reported",
  productId: null,
  effectiveProductId: null,
  createdAt: new Date("2026-12-02T09:00:00.000Z"),
};

const PRODUCT: Product = {
  id: "product-a",
  name: "Blog",
  createdAt: AT,
  updatedAt: AT,
  repositories: [{ id: "r1", fullName: "acme/blog", githubId: "R_1" }],
  extension: null,
  workItemCount: 1,
};

function run(overrides: Partial<Run> = {}): Run {
  return {
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "origin",
    attempt: 1,
    repository: "acme/blog",
    branch: "feature/afk-18",
    startedAt: AT,
    startSha: "a".repeat(40),
    phase: "implementing",
    fixCount: 0,
    result: "succeeded",
    failureKind: null,
    failureDetail: null,
    failedCheck: null,
    finishedAt: AT,
    activeMs: 0,
    costUsd: 0,
    sessionId: null,
    prNumber: 7,
    prUrl: "https://github.com/acme/blog/pull/7",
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
    targetSha: null,
    conflictHeadSha: null,
    placeKind: null,
    pushedSha: null,
    report: null,
    reportUnreadable: false,
    reviewReport: null,
    reviewReportUnreadable: false,
    changeSummary: null,
    autoReviewReasons: null,
    ...overrides,
  };
}

function report(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "Done.",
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
    ...overrides,
  };
}

function finding(title: string): ReviewReport["findings"][number] {
  return {
    path: "src/a.ts",
    line: 1,
    label: "imo",
    depth: null,
    aspect: null,
    title,
    body: "Body.",
    checked: [],
  };
}

const TARGET: PullRequestTarget = {
  id: "PR_1",
  repository: "acme/blog",
  repositoryId: "R_1",
  number: 7,
  url: "https://github.com/acme/blog/pull/7",
  headShaAtLabel: "a".repeat(40),
  superseded: false,
  rereviewPending: null,
  relabelKept: false,
};

// 保存先の偽物。タスクの実行は、タスクの ID ごとに新しい順で渡す。
function setUp(
  options: {
    items?: readonly WorkItem[];
    runs?: Readonly<Record<string, readonly Run[]>>;
    reviewItems?: readonly ReviewItemOfPullRequest[];
    creations?: readonly PullRequestCreation[];
    issue?: IssueLocation;
    targets?: Readonly<Record<string, PullRequestTarget>>;
    products?: readonly Product[];
  } = {},
) {
  const items = options.items ?? [ORIGIN, REVIEW];
  const runs = options.runs ?? { origin: [run()] };
  return createResolveReviewOrigin({
    repository: { findById: (id) => items.find((item) => item.id === id) },
    runs: {
      listByWorkItem: (id) => runs[id] ?? [],
      listPullRequestCreations: () =>
        options.creations ?? [
          {
            runId: "run-1",
            workItemId: "origin",
            repositoryId: null,
            pushedSha: null,
          },
        ],
    },
    pullRequests: {
      findByWorkItem: (id) => options.targets?.[id],
      listReviewItems: () =>
        options.reviewItems ?? [{ workItemId: "review", repositoryId: "R_1" }],
    },
    issues: { findByWorkItem: () => options.issue },
    products: {
      findById: (id) =>
        (options.products ?? [PRODUCT]).find((product) => product.id === id),
    },
  });
}

describe("reviewOf", () => {
  test("links the item to the review of its pull request", () => {
    const link = setUp().reviewOf(ORIGIN, [run()]);

    expect(link).toEqual({
      id: "review",
      number: 21,
      status: "reported",
      findingCount: null,
      rereviewPending: false,
    });
  });

  test("counts the findings of the latest report", () => {
    const resolver = setUp({
      runs: {
        review: [
          run({
            id: "run-r",
            workItemId: "review",
            reviewReport: report({
              findings: [finding("One"), finding("Two")],
            }),
          }),
        ],
      },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.findingCount).toBe(2);
  });

  test("counts no findings for a report that has none", () => {
    const resolver = setUp({
      runs: {
        review: [
          run({
            id: "run-r",
            workItemId: "review",
            reviewReport: report(),
          }),
        ],
      },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.findingCount).toBe(0);
  });

  test("does not count the findings of a report that has no structure", () => {
    const resolver = setUp({
      runs: {
        review: [
          run({
            id: "run-r",
            workItemId: "review",
            reviewReport: report({ unstructured: true }),
          }),
        ],
      },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.findingCount).toBeNull();
  });

  test("does not count the findings of an older report when the newest run has none", () => {
    const resolver = setUp({
      runs: {
        review: [
          run({ id: "run-2", workItemId: "review" }),
          run({
            id: "run-1",
            workItemId: "review",
            reviewReport: report({ findings: [finding("One")] }),
          }),
        ],
      },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.findingCount).toBeNull();
  });

  test("counts the findings of the newest report, not of an older one", () => {
    const resolver = setUp({
      runs: {
        review: [
          run({
            id: "run-2",
            workItemId: "review",
            reviewReport: report({ findings: [finding("One")] }),
          }),
          run({
            id: "run-1",
            workItemId: "review",
            reviewReport: report({
              findings: [finding("One"), finding("Two")],
            }),
          }),
        ],
      },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.findingCount).toBe(1);
  });

  test("does not count the findings of a report that stopped before running the code", () => {
    const resolver = setUp({
      runs: {
        review: [
          run({
            id: "run-r",
            workItemId: "review",
            reviewReport: report({
              outcome: "stopped",
              stopReason: "Unsafe to run.",
              findings: [finding("One")],
            }),
          }),
        ],
      },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.findingCount).toBeNull();
  });

  test("does not count the findings of a report that left something out", () => {
    const resolver = setUp({
      runs: {
        review: [
          run({
            id: "run-r",
            workItemId: "review",
            reviewReport: report({
              truncated: true,
              findings: [finding("One")],
            }),
          }),
        ],
      },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.findingCount).toBeNull();
  });

  test("does not say that a report that left something out has no finding", () => {
    const resolver = setUp({
      runs: {
        review: [
          run({
            id: "run-r",
            workItemId: "review",
            reviewReport: report({ truncated: true }),
          }),
        ],
      },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.findingCount).toBeNull();
  });

  test("does not count the findings of a review that is not at a state that shows its result", () => {
    const resolver = setUp({
      items: [ORIGIN, { ...REVIEW, status: "running" }],
      runs: {
        review: [
          run({
            id: "run-r",
            workItemId: "review",
            reviewReport: report({ findings: [finding("One")] }),
          }),
        ],
      },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.findingCount).toBeNull();
  });

  test("counts the findings of a completed review", () => {
    const resolver = setUp({
      items: [ORIGIN, { ...REVIEW, status: "done" }],
      runs: {
        review: [
          run({
            id: "run-r",
            workItemId: "review",
            reviewReport: report({ findings: [finding("One")] }),
          }),
        ],
      },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.findingCount).toBe(1);
  });

  test("says that a waiting review waits for a re-review", () => {
    const resolver = setUp({
      items: [ORIGIN, { ...REVIEW, status: "todo" }],
      targets: { review: { ...TARGET, rereviewPending: "reply" } },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.rereviewPending).toBe(true);
  });

  test("says that a waiting review waits for no re-review when nothing was asked", () => {
    const resolver = setUp({
      items: [ORIGIN, { ...REVIEW, status: "todo" }],
      targets: { review: TARGET },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.rereviewPending).toBe(false);
  });

  test("says that a review that is not waiting waits for no re-review", () => {
    const resolver = setUp({
      targets: { review: { ...TARGET, rereviewPending: "reply" } },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.rereviewPending).toBe(false);
  });

  test("takes the newest of two reviews of the pull request", () => {
    const older: WorkItem = {
      ...REVIEW,
      id: "older",
      number: 19,
      createdAt: AT,
    };
    const resolver = setUp({
      items: [ORIGIN, older, REVIEW],
      reviewItems: [
        { workItemId: "older", repositoryId: "R_1" },
        { workItemId: "review", repositoryId: "R_1" },
      ],
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.id).toBe("review");
  });

  test("takes the one of the larger number when two reviews were added at the same time", () => {
    const sameTime: WorkItem = {
      ...REVIEW,
      id: "same-time",
      number: 20,
    };
    const resolver = setUp({
      items: [ORIGIN, sameTime, REVIEW],
      reviewItems: [
        { workItemId: "review", repositoryId: "R_1" },
        { workItemId: "same-time", repositoryId: "R_1" },
      ],
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.id).toBe("review");
  });

  test("skips a review that was deleted and takes the one before it", () => {
    const older: WorkItem = { ...REVIEW, id: "older", number: 19 };
    const resolver = setUp({
      items: [ORIGIN, older],
      reviewItems: [
        { workItemId: "older", repositoryId: "R_1" },
        { workItemId: "review", repositoryId: "R_1" },
      ],
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.id).toBe("older");
  });

  test("links to nothing when every review was deleted", () => {
    const resolver = setUp({ items: [ORIGIN] });

    expect(resolver.reviewOf(ORIGIN, [run()])).toBeNull();
  });

  test("links to nothing when the pull request has no review", () => {
    const resolver = setUp({ reviewItems: [] });

    expect(resolver.reviewOf(ORIGIN, [run()])).toBeNull();
  });

  test("does not link to an item of another kind", () => {
    const resolver = setUp({
      items: [ORIGIN, { ...REVIEW, kind: "feature" }],
    });

    expect(resolver.reviewOf(ORIGIN, [run()])).toBeNull();
  });

  test("links a review item to no review of its own", () => {
    expect(setUp().reviewOf(REVIEW, [run()])).toBeNull();
  });

  test("links to nothing when the item has no pull request", () => {
    expect(
      setUp().reviewOf(ORIGIN, [run({ prNumber: null, prUrl: null })]),
    ).toBeNull();
  });

  test("links to nothing for a waiting item, which does not show its old pull request", () => {
    expect(setUp().reviewOf({ ...ORIGIN, status: "todo" }, [run()])).toBeNull();
  });

  test("links to nothing when the item has no run", () => {
    expect(setUp().reviewOf(ORIGIN, [])).toBeNull();
  });

  test("takes the pull request of the latest run that made one, not of a revision run", () => {
    const revision = run({
      id: "run-2",
      originRunId: "run-1",
      prNumber: 7,
    });

    expect(setUp().reviewOf(ORIGIN, [revision, run()])?.id).toBe("review");
  });

  test("does not link a review of a repository with another id than the registered one", () => {
    const resolver = setUp({
      reviewItems: [{ workItemId: "review", repositoryId: "R_2" }],
    });

    expect(resolver.reviewOf(ORIGIN, [run()])).toBeNull();
  });

  test("does not link a review of a repository with another id than the one of the Issue", () => {
    const resolver = setUp({
      products: [],
      issue: {
        id: "I_1",
        repository: "acme/blog",
        repositoryId: "R_1",
        number: 3,
        url: "https://github.com/acme/blog/issues/3",
      },
      reviewItems: [{ workItemId: "review", repositoryId: "R_2" }],
    });

    expect(resolver.reviewOf(ORIGIN, [run()])).toBeNull();
  });

  test("links when the Issue and the registered repository agree with the id of the review", () => {
    const resolver = setUp({
      issue: {
        id: "I_1",
        repository: "Acme/Blog",
        repositoryId: "R_1",
        number: 3,
        url: "https://github.com/acme/blog/issues/3",
      },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.id).toBe("review");
  });

  test("does not link when the Issue and the registered repository disagree with each other", () => {
    const resolver = setUp({
      issue: {
        id: "I_1",
        repository: "acme/blog",
        repositoryId: "R_0",
        number: 3,
        url: "https://github.com/acme/blog/issues/3",
      },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])).toBeNull();
  });

  test("ignores the id of an Issue of another repository", () => {
    const resolver = setUp({
      issue: {
        id: "I_1",
        repository: "acme/other",
        repositoryId: "R_0",
        number: 3,
        url: "https://github.com/acme/other/issues/3",
      },
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.id).toBe("review");
  });

  test("links on the name and the number when no id was recorded", () => {
    const resolver = setUp({
      products: [
        {
          ...PRODUCT,
          repositories: [{ id: "r1", fullName: "acme/blog", githubId: null }],
        },
      ],
      reviewItems: [{ workItemId: "review", repositoryId: "R_9" }],
    });

    expect(resolver.reviewOf(ORIGIN, [run()])?.id).toBe("review");
  });

  test("links on the name and the number when the item has no product", () => {
    const resolver = setUp({
      reviewItems: [{ workItemId: "review", repositoryId: "R_9" }],
    });

    expect(
      resolver.reviewOf({ ...ORIGIN, effectiveProductId: null }, [run()])?.id,
    ).toBe("review");
  });
});

// `ORIGIN` へのリンク。
const ORIGIN_LINK = { id: "origin", number: 18, title: "Add search" };

describe("originItemOf", () => {
  test("links the review to the item whose run created the pull request", () => {
    expect(setUp().originItemOf(TARGET)).toEqual(ORIGIN_LINK);
  });

  test("links to nothing for a review that has no pull request", () => {
    expect(setUp().originItemOf(undefined)).toBeNull();
  });

  test("links to nothing when no run created the pull request", () => {
    expect(setUp({ creations: [] }).originItemOf(TARGET)).toBeNull();
  });

  test("skips a run of an item that was deleted", () => {
    expect(setUp({ items: [REVIEW] }).originItemOf(TARGET)).toBeNull();
  });

  test("skips a run of a review item", () => {
    const resolver = setUp({
      creations: [
        {
          runId: "run-1",
          workItemId: "review",
          repositoryId: null,
          pushedSha: null,
        },
      ],
    });

    expect(resolver.originItemOf(TARGET)).toBeNull();
  });

  test("links to the item even when the pull request is no longer its current one", () => {
    const newer = run({
      id: "run-2",
      prNumber: 9,
      prUrl: "https://github.com/acme/blog/pull/9",
    });
    const resolver = setUp({ runs: { origin: [newer, run()] } });

    expect(resolver.originItemOf(TARGET)).toEqual(ORIGIN_LINK);
  });

  test("links to the item even when it was put back to waiting", () => {
    const resolver = setUp({ items: [{ ...ORIGIN, status: "todo" }, REVIEW] });

    expect(resolver.originItemOf(TARGET)).toEqual(ORIGIN_LINK);
  });

  test("takes the item of the newest run that created the pull request", () => {
    const other: WorkItem = { ...ORIGIN, id: "other", number: 30 };
    const resolver = setUp({
      items: [ORIGIN, other, REVIEW],
      creations: [
        {
          runId: "run-9",
          workItemId: "other",
          repositoryId: null,
          pushedSha: null,
        },
        {
          runId: "run-1",
          workItemId: "origin",
          repositoryId: null,
          pushedSha: null,
        },
      ],
    });

    expect(resolver.originItemOf(TARGET)).toEqual({
      ...ORIGIN_LINK,
      id: "other",
      number: 30,
    });
  });

  test("passes over the item of a deleted run and takes the next", () => {
    const resolver = setUp({
      items: [ORIGIN, REVIEW],
      creations: [
        {
          runId: "run-9",
          workItemId: "other",
          repositoryId: null,
          pushedSha: null,
        },
        {
          runId: "run-1",
          workItemId: "origin",
          repositoryId: null,
          pushedSha: null,
        },
      ],
    });

    expect(resolver.originItemOf(TARGET)).toEqual(ORIGIN_LINK);
  });

  test("does not link an item whose repository has another id than the pull request", () => {
    expect(setUp().originItemOf({ ...TARGET, repositoryId: "R_2" })).toBeNull();
  });

  test("links on the name and the number when the item recorded no id", () => {
    const resolver = setUp({
      products: [
        {
          ...PRODUCT,
          repositories: [{ id: "r1", fullName: "acme/blog", githubId: null }],
        },
      ],
    });

    expect(resolver.originItemOf({ ...TARGET, repositoryId: "R_9" })).toEqual(
      ORIGIN_LINK,
    );
  });
});

describe("originItemOf and the ID that the run recorded", () => {
  test("skips a run that recorded another repository than the pull request", () => {
    const resolver = setUp({
      creations: [
        {
          runId: "run-1",
          workItemId: "origin",
          repositoryId: "R_2",
          pushedSha: null,
        },
      ],
    });

    expect(resolver.originItemOf(TARGET)).toBeNull();
  });

  test("links a run that recorded the same repository, whatever the product says", () => {
    const resolver = setUp({
      creations: [
        {
          runId: "run-1",
          workItemId: "origin",
          repositoryId: "R_1",
          pushedSha: null,
        },
      ],
      products: [
        {
          ...PRODUCT,
          repositories: [{ id: "r1", fullName: "acme/blog", githubId: "R_9" }],
        },
      ],
    });

    expect(resolver.originItemOf(TARGET)).toEqual(ORIGIN_LINK);
  });
});

describe("originForHandoff", () => {
  const BOUND: PullRequestTarget = TARGET;

  test("returns the item, the run that made the pull request, and what was verified", () => {
    expect(setUp().originForHandoff(BOUND, "review")).toEqual({
      item: ORIGIN,
      originRunId: "run-1",
      verified: true,
      current: true,
    });
  });

  test("returns nothing for a review without a pull request", () => {
    expect(setUp().originForHandoff(undefined, "review")).toBeNull();
  });

  test("returns nothing when no run made the pull request", () => {
    expect(
      setUp({ creations: [] }).originForHandoff(BOUND, "review"),
    ).toBeNull();
  });

  test("verifies by the ID that the run recorded", () => {
    const resolver = setUp({
      creations: [
        {
          runId: "run-1",
          workItemId: "origin",
          repositoryId: "R_1",
          pushedSha: null,
        },
      ],
      products: [
        {
          ...PRODUCT,
          repositories: [{ id: "r1", fullName: "acme/blog", githubId: null }],
        },
      ],
    });

    expect(resolver.originForHandoff(BOUND, "review")?.verified).toBe(true);
  });

  test("verifies by the ID in the registration of the product when the run recorded none", () => {
    expect(setUp().originForHandoff(BOUND, "review")?.verified).toBe(true);
  });

  test("verifies by the record of the Issue when the run recorded none", () => {
    const resolver = setUp({
      issue: {
        id: "I_1",
        repository: "acme/blog",
        repositoryId: "R_1",
        number: 3,
        url: "https://github.com/acme/blog/issues/3",
      },
      products: [
        {
          ...PRODUCT,
          repositories: [{ id: "r1", fullName: "acme/blog", githubId: null }],
        },
      ],
    });

    expect(resolver.originForHandoff(BOUND, "review")?.verified).toBe(true);
  });

  test("does not verify when no ID is known", () => {
    const resolver = setUp({
      products: [
        {
          ...PRODUCT,
          repositories: [{ id: "r1", fullName: "acme/blog", githubId: null }],
        },
      ],
    });

    expect(resolver.originForHandoff(BOUND, "review")?.verified).toBe(false);
  });

  test("is not current when the run is not the newest run that made a pull request of the item", () => {
    const newer = run({
      id: "run-2",
      prNumber: 9,
      prUrl: "https://github.com/acme/blog/pull/9",
    });
    const resolver = setUp({ runs: { origin: [newer, run()] } });

    expect(resolver.originForHandoff(BOUND, "review")?.current).toBe(false);
  });

  test("is not current when another item holds the newer review of the pull request", () => {
    const newerReview: WorkItem = {
      ...REVIEW,
      id: "review-2",
      number: 22,
      createdAt: new Date("2026-12-03T09:00:00.000Z"),
    };
    const resolver = setUp({
      items: [ORIGIN, REVIEW, newerReview],
      reviewItems: [
        { workItemId: "review", repositoryId: "R_1" },
        { workItemId: "review-2", repositoryId: "R_1" },
      ],
    });

    expect(resolver.originForHandoff(BOUND, "review")?.current).toBe(false);
  });

  test("is not current when the item was put back to waiting", () => {
    const resolver = setUp({ items: [{ ...ORIGIN, status: "todo" }, REVIEW] });

    expect(resolver.originForHandoff(BOUND, "review")?.current).toBe(false);
  });
});

describe("reviewOf and the ID that the run recorded", () => {
  test("links the review of a pull request of the repository that the run recorded", () => {
    const resolver = setUp({
      products: [
        {
          ...PRODUCT,
          repositories: [{ id: "r1", fullName: "acme/blog", githubId: "R_9" }],
        },
      ],
    });

    expect(resolver.reviewOf(ORIGIN, [run({ repositoryId: "R_1" })])?.id).toBe(
      "review",
    );
  });

  test("does not link the review of another repository than the run recorded", () => {
    expect(setUp().reviewOf(ORIGIN, [run({ repositoryId: "R_2" })])).toBeNull();
  });
});
