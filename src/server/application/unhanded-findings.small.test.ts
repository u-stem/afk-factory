import { describe, expect, test } from "bun:test";

import type {
  HandoffCandidate,
  HandoffRecord,
} from "@/server/application/ports/review-handoff-store";
import { createFindUnhandedFindings } from "@/server/application/unhanded-findings";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { FINDING_FIX_LIMIT } from "@/server/domain/pull-request-review";
import type { WorkItem } from "@/server/domain/work-item";

const AT = new Date("2026-12-11T09:00:00.000Z");
const HEAD = "a".repeat(40);
const MOVED = "c".repeat(40);

function workItem(overrides: Partial<WorkItem>): WorkItem {
  return {
    id: "review",
    source: "github_pull_request",
    number: 2,
    title: "Item",
    kind: "review",
    description: "",
    productId: null,
    repository: null,
    status: "reported",
    position: 0,
    effectiveProductId: null,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

const CANDIDATE: HandoffCandidate = {
  runId: "run-review",
  reviewItemId: "review",
  pullRequest: {
    id: "PR_1",
    repository: "acme/blog",
    repositoryId: "R_1",
    number: 1,
    url: "https://github.com/acme/blog/pull/1",
  },
  report: {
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
  },
  findingCount: 1,
  trusted: true,
  allowedMode: "executing",
  post: null,
  postRequested: false,
  finishedAt: AT,
  rounds: 0,
};

// 確認待ちの元のタスクを持つレビューについて、渡さずに残る指摘を求める。
function find(
  options: {
    readonly candidate?: HandoffCandidate | null;
    readonly decided?: HandoffRecord;
    readonly origin?: "in_review" | "running" | null;
    readonly head?: string;
    readonly item?: null;
    readonly findingFixLimit?: number;
  } = {},
) {
  const { origin = "in_review", candidate = CANDIDATE } = options;
  return createFindUnhandedFindings({
    store: {
      findByRunId: () => options.decided,
      findUndecided: () => candidate ?? undefined,
    },
    workItems: {
      findById: () => (options.item === null ? undefined : workItem({})),
    },
    pullRequests: { findByWorkItem: () => undefined },
    origins: {
      originForHandoff: () =>
        origin === null
          ? null
          : {
              item: workItem({ id: "origin", kind: "feature", status: origin }),
              originRunId: "run-origin",
              verified: true,
              current: true,
            },
    },
    runs: { lastPushedSha: () => HEAD },
    clock: { now: () => AT },
  })(
    { runId: "run-review", workItemId: "review", headSha: HEAD },
    { state: "open", headSha: options.head ?? HEAD },
    {
      ...DEFAULT_FACTORY_SETTINGS,
      pullRequestReview: true,
      pullRequestReviewPosting: true,
      reviewFindingFix: true,
      findingFixLimit: options.findingFixLimit ?? FINDING_FIX_LIMIT,
    },
  );
}

function decided(
  outcome: HandoffRecord["outcome"],
  findingCount = 3,
): HandoffRecord {
  return { outcome, findingCount, decidedAt: AT };
}

describe("createFindUnhandedFindings", () => {
  test("finds nothing when the findings can be handed off", () => {
    expect(find()).toBeNull();
  });

  test("finds nothing while the origin item is running", () => {
    expect(find({ origin: "running" })).toBeNull();
  });

  test("finds the minor findings that wait for a person", () => {
    expect(find({ candidate: { ...CANDIDATE, rounds: 2 } })).toEqual({
      count: 1,
      reason: "minor_only",
    });
  });

  test.each(["in_review", "running"] as const)(
    "finds the findings of a head that moved on GitHub while the origin item is %s",
    (origin) => {
      expect(find({ origin, head: MOVED })).toEqual({
        count: 1,
        reason: "head_moved",
      });
    },
  );

  test.each(["in_review", "running"] as const)(
    "finds the findings over the limit of the fixes while the origin item is %s",
    (origin) => {
      const { report } = CANDIDATE;
      expect(
        find({
          origin,
          candidate: {
            ...CANDIDATE,
            report:
              report === null
                ? null
                : {
                    ...report,
                    findings: report.findings.map((finding) => ({
                      ...finding,
                      label: "must" as const,
                    })),
                  },
            rounds: FINDING_FIX_LIMIT,
          },
        }),
      ).toEqual({ count: 1, reason: "limit_reached" });
    },
  );

  test("reads the limit of the fixes from the settings", () => {
    const { report } = CANDIDATE;
    const candidate = {
      ...CANDIDATE,
      report:
        report === null
          ? null
          : {
              ...report,
              findings: report.findings.map((finding) => ({
                ...finding,
                label: "must" as const,
              })),
            },
      rounds: 1,
    };

    expect([
      find({ candidate, findingFixLimit: 1 }),
      find({ candidate, findingFixLimit: 2 }),
    ]).toEqual([{ count: 1, reason: "limit_reached" }, null]);
  });

  test("finds nothing in a review without findings", () => {
    expect(
      find({
        candidate: {
          ...CANDIDATE,
          report:
            CANDIDATE.report === null
              ? null
              : { ...CANDIDATE.report, findings: [] },
          findingCount: 0,
        },
      }),
    ).toBeNull();
  });

  test("finds nothing for a pull request that the factory did not make", () => {
    expect(find({ origin: null, decided: decided("setting_off") })).toBeNull();
  });

  test("uses the decision that is already recorded", () => {
    expect(find({ decided: decided("limit_reached") })).toEqual({
      count: 3,
      reason: "limit_reached",
    });
  });

  test("finds nothing when the findings are already handed off", () => {
    expect(find({ decided: decided("handed_off") })).toBeNull();
  });

  test("finds nothing for a run that is not a candidate", () => {
    expect(find({ candidate: null })).toBeNull();
  });

  test("finds nothing when the review item is gone", () => {
    expect(find({ item: null })).toBeNull();
  });
});
