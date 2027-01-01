import { describe, expect, test } from "bun:test";

import type { PullRequestTarget } from "@/server/application/ports/pull-request-intake-store";
import type { Run } from "@/server/application/ports/run-repository";
import { createReadOriginRequest } from "@/server/application/read-origin-request";
import type { ReviewOriginResolver } from "@/server/application/resolve-review-origin";
import { fakeContext } from "@/server/application/run-work-item-context.test-support";
import { createFakeSplitChild } from "@/server/application/split-parent.test-support";
import type { ChangeRequest } from "@/server/domain/change-request";
import type { RunRequirements } from "@/server/domain/requirements";
import type { RunScreenshots } from "@/server/domain/screenshots";

const AT = new Date("2026-12-01T09:00:00.000Z");
const DIGEST = "d".repeat(64);
const { item: ITEM, run: RUN } = fakeContext(AT);

const TARGET: PullRequestTarget = {
  id: "PR_1",
  repository: "acme/blog",
  repositoryId: "R_1",
  number: 7,
  url: "https://github.com/acme/blog/pull/7",
  headShaAtLabel: null,
  superseded: false,
  rereviewPending: null,
  relabelKept: false,
};

const REQUIREMENTS: RunRequirements = {
  runId: "run-0",
  summary: "Search the posts",
  acceptanceCriteria: ["The list narrows"],
  constraints: ["Keep the list under one second"],
  outOfScope: ["Searching the body"],
  openQuestions: [],
  digest: DIGEST,
  costUsd: 0,
  activeMs: 0,
  createdAt: AT,
  approvedAt: AT,
  approvedDigest: DIGEST,
  approvedEntry: null,
};

const SCREENSHOTS: RunScreenshots = {
  runId: "run-1",
  headSha: "a".repeat(40),
  mockupRunId: "run-0",
  mockupApproved: true,
  createdAt: AT,
  state: "started",
};

function changeRequest(originRunId: string, body: string): ChangeRequest {
  return {
    id: `request-${body}`,
    workItemId: "origin",
    originRunId,
    entries: [
      { id: `entry-${body}`, kind: "screen", body, github: null, reply: null },
    ],
    requestedAt: AT,
    runId: "run-9",
    withdrawnAt: null,
  };
}

function read(
  options: {
    origin?: ReturnType<ReviewOriginResolver["originForHandoff"]>;
    run?: Run | null;
    requirements?: RunRequirements;
    splitChild?: boolean;
  } = {},
) {
  const owners: string[] = [];
  // PR を作った実行は、入力待ちから続けた実行である。要件は、流れの最初の実行のものを読む。
  const { splits, runs, runDesigns, runRequirements } = createFakeSplitChild({
    run: { ...RUN, id: "run-1", continuesRunId: "run-0" },
    requirements:
      options.requirements === undefined ? [] : [options.requirements],
  }).deps;
  const request = createReadOriginRequest({
    origins: {
      originForHandoff: () =>
        options.origin === undefined
          ? {
              item: { ...ITEM, title: "Add search", description: "Find posts" },
              originRunId: "run-1",
              verified: true,
              current: false,
            }
          : options.origin,
    },
    splits:
      options.splitChild === true
        ? splits
        : { ...splits, findParentOf: () => undefined },
    runs: options.run === null ? { findById: () => undefined } : runs,
    runDesigns,
    runScreenshots: {
      findByRun: (runId) => (runId === "run-1" ? SCREENSHOTS : undefined),
    },
    runRequirements: {
      findLatestOfFlow: (ownerRunId) => {
        owners.push(ownerRunId);
        return runRequirements.findLatestOfFlow(ownerRunId);
      },
    },
    changeRequests: {
      listStartedByWorkItem: () => [
        changeRequest("run-1", "Rename it"),
        changeRequest("run-old", "Of a closed pull request"),
      ],
    },
  })(TARGET, "review");
  return { request, owners };
}

describe("the original request of a pull request", () => {
  test("has the captured screens of the run that made it", () => {
    expect(read().request?.screenshots).toBe(SCREENSHOTS);
  });

  test("has the title and the description of the item that made it", () => {
    expect(read().request).toMatchObject({
      title: "Add search",
      description: "Find posts",
      acceptanceCriteria: [],
      constraints: [],
      outOfScope: [],
    });
  });

  test("is unknown when no item of the factory made it", () => {
    expect(read({ origin: null }).request).toBeNull();
  });

  test("is unknown when the ID of the repository does not confirm the item", () => {
    expect(
      read({
        origin: {
          item: ITEM,
          originRunId: "run-1",
          verified: false,
          current: true,
        },
      }).request,
    ).toBeNull();
  });

  test("has the approved requirements of the flow", () => {
    const { request, owners } = read({ requirements: REQUIREMENTS });

    // 要件と設計を、同じ流れから探す。
    expect(owners).toEqual(["run-0", "run-0"]);
    expect(request).toMatchObject({
      acceptanceCriteria: ["The list narrows"],
      constraints: ["Keep the list under one second"],
      outOfScope: ["Searching the body"],
    });
  });

  test("has the rest of the approved requirements, and the design of the parent of a sub-item", () => {
    const { request } = read({
      requirements: { ...REQUIREMENTS, openQuestions: ["Which label?"] },
      splitChild: true,
    });

    expect(request).toMatchObject({
      summary: "Search the posts",
      openQuestions: ["Which label?"],
      design: { design: { approach: "Filter the list." }, shared: true },
    });
  });

  test("leaves out requirements that no one approved", () => {
    expect(
      read({
        requirements: {
          ...REQUIREMENTS,
          approvedAt: null,
          approvedDigest: null,
          approvedEntry: null,
        },
      }).request,
    ).toMatchObject({
      acceptanceCriteria: [],
      constraints: [],
      outOfScope: [],
    });
  });

  test("has no requirements when the run is gone", () => {
    expect(
      read({ run: null, requirements: REQUIREMENTS }).request,
    ).toMatchObject({ acceptanceCriteria: [], outOfScope: [] });
  });

  test("has the share of the parent for a child of a split item", () => {
    expect(read({ splitChild: true }).request).toMatchObject({
      acceptanceCriteria: ["The list narrows"],
      constraints: ["Keep the order of the parent"],
      outOfScope: ["Searching the body of the parent"],
      inherited: true,
    });
  });

  test("has only the change requests for this pull request", () => {
    expect(read().request?.requests.map(({ body }) => body)).toEqual([
      "Rename it",
    ]);
  });
});
