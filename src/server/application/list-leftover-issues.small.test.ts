import { describe, expect, test } from "bun:test";

import { createListLeftoverIssues } from "@/server/application/list-leftover-issues";
import type { IssueLeftoverTarget } from "@/server/application/ports/issue-leftover-store";
import { omissionsSection } from "@/server/domain/pr-omissions";
import type { WorkItem } from "@/server/domain/work-item";

const AT = new Date("2026-12-20T00:00:00.000Z");
const TARGET: IssueLeftoverTarget = {
  workItemId: "item-1",
  workItemNumber: 12,
  title: "Add search",
  runId: "run-1",
  mergedAt: AT,
  pullRequest: {
    repository: "acme/web",
    repositoryId: "R_1",
    number: 7,
    url: "https://github.com/acme/web/pull/7",
  },
  issue: {
    id: "I_1",
    repository: "acme/web",
    repositoryId: "R_1",
    number: 3,
    url: "https://github.com/acme/web/issues/3",
  },
  record: {
    openSeenAt: AT,
    unreadableAt: null,
    closedSeenAt: null,
    keptAt: null,
  },
  closure: undefined,
};
const PENDING = {
  requestedAt: AT,
  commentedAt: null,
  closedAt: null,
  gaveUpAt: null,
};

function list(
  target: Partial<IssueLeftoverTarget> = {},
  bodies: readonly string[] = [],
  workItem?: WorkItem,
) {
  return createListLeftoverIssues({
    leftovers: { listTargets: () => [{ ...TARGET, ...target }] },
    runs: { prBodies: (runId) => (runId === "run-1" ? bodies : []) },
    workItems: { findById: () => workItem },
    issues: { findByWorkItem: () => ({ ...TARGET, ...target }).issue },
    splits: { findParentOf: () => undefined },
    products: { findRepository: () => undefined },
  })();
}

describe("createListLeftoverIssues", () => {
  test("lists an item with its Issue and the parts of the newest text of the pull request", () => {
    const items = list({}, [
      omissionsSection([
        { part: "Sorting", reason: "Too big", decidedBy: "agent" },
      ]),
      omissionsSection([]),
    ]);

    expect(items).toEqual([
      {
        workItemId: "item-1",
        workItemNumber: 12,
        title: "Add search",
        productId: null,
        mergedAt: AT,
        issue: TARGET.issue,
        leftover: {
          state: "open",
          closable: true,
          omissions: {
            kind: "listed",
            parts: [{ part: "Sorting", reason: "Too big", decidedBy: "agent" }],
          },
          pullRequestUrl: "https://github.com/acme/web/pull/7",
        },
      },
    ]);
  });

  test("tells the product that applies to the item", () => {
    const item: WorkItem = {
      id: "item-1",
      number: 12,
      position: 1,
      effectiveProductId: "product-1",
      title: "Add search",
      kind: "feature",
      description: "",
      productId: null,
      repository: "acme/web",
      pattern: null,
      patternJudgedAt: null,
      patternChosenBy: null,
      patternReason: null,
      source: "github_issue",
      status: "done",
      startAfter: null,
      createdAt: AT,
      updatedAt: AT,
    };

    expect(list({}, [], item)[0]?.productId).toBe("product-1");
  });

  test("says that the parts are unknown when no text of the pull request was kept", () => {
    expect(list()[0]?.leftover.omissions).toEqual({ kind: "unknown" });
  });

  test("leaves out an item whose Issue was never read as open", () => {
    expect(list({ record: undefined })).toEqual([]);
  });

  test.each([
    [
      "an Issue of another repository",
      { issue: { ...TARGET.issue, repositoryId: "R_2" } },
      false,
    ],
    [
      "a renamed repository",
      { issue: { ...TARGET.issue, repository: "acme/old" } },
      true,
    ],
    ["a plan that is not settled", { closure: PENDING }, false],
    ["a plan that gave up", { closure: { ...PENDING, gaveUpAt: AT } }, true],
  ])(
    "decides whether the factory may close it (%s)",
    (_case, change, expected) => {
      expect(list(change)[0]?.leftover.closable).toBe(expected);
    },
  );
});
