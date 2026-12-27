import { describe, expect, test } from "bun:test";

import { createListFinishedWorkItems } from "@/server/application/list-finished-work-items";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { ParentOf } from "@/server/application/work-item-lineage";
import type { WorkItemSummary } from "@/server/domain/work-item";

const SUMMARY: WorkItemSummary = {
  id: "id-1",
  source: "ui",
  number: 1,
  title: "Add a work item",
  kind: "feature",
  status: "done",
  position: 0,
  effectiveProductId: null,
  repository: null,
  createdAt: new Date("2026-12-01T09:00:00.000Z"),
  finishedAt: null,
};

const RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "id-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: new Date("2026-12-01T09:00:00.000Z"),
  startSha: null,
  phase: "publishing",
  fixCount: 0,
  result: "succeeded",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: new Date("2026-12-01T09:30:00.000Z"),
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: 3,
  prUrl: "https://github.com/acme/web/pull/3",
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
  closeReason: null,
  humanCommitCount: null,
  originRunId: null,
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  report: null,
  reportUnreadable: false,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  risk: null,
  autoReviewReasons: null,
  targetSha: null,
  conflictHeadSha: null,
};

function items(count: number): WorkItemSummary[] {
  return Array.from({ length: count }, (_, index) => ({
    ...SUMMARY,
    id: `id-${index + 1}`,
    number: index + 1,
  }));
}

// 保存先は、受けた上限まで `stored` の先頭から返す。受けた問い合わせと、実行を読んだ ID を記録する。
function setUp(
  stored: WorkItemSummary[],
  runs: readonly Run[] = [],
  splitParents: readonly string[] = [],
  parentOf: ParentOf = () => null,
) {
  const queries: Parameters<WorkItemRepository["listFinished"]>[0][] = [];
  const runQueries: (readonly string[])[] = [];
  const listFinishedWorkItems = createListFinishedWorkItems({
    repository: {
      listFinished: (query) => {
        queries.push(query);
        return stored.slice(0, query.limit);
      },
    },
    runs: {
      listLatest: (ids) => {
        runQueries.push(ids);
        return new Map(
          runs
            .filter((run) => ids.includes(run.workItemId))
            .map((run) => [run.workItemId, run]),
        );
      },
    },
    splits: {
      listParentsAmong: (ids) =>
        new Set(splitParents.filter((id) => ids.includes(id))),
    },
    parentOf,
  });
  return { listFinishedWorkItems, queries, runQueries };
}

describe("createListFinishedWorkItems", () => {
  test("asks the repository for one more item than the limit", () => {
    const { listFinishedWorkItems, queries } = setUp([]);

    listFinishedWorkItems({ limit: 50, productId: "p" });

    expect(queries).toEqual([{ limit: 51, productId: "p" }]);
  });

  test("links a sub-item to its parent", () => {
    const parent = {
      id: "parent",
      number: 9,
      title: "Split parent",
      status: "awaiting_children",
    } as const;
    const { listFinishedWorkItems } = setUp(items(2), [], [], (id) =>
      id === "id-2" ? parent : null,
    );

    const page = listFinishedWorkItems({ limit: 2, productId: undefined });

    expect(page.items.map((item) => item.parent)).toEqual([null, parent]);
  });

  test("asks the repository for one group", () => {
    const { listFinishedWorkItems, queries } = setUp([]);

    listFinishedWorkItems({
      limit: 50,
      productId: undefined,
      group: "reviews",
    });

    expect(queries).toEqual([
      { limit: 51, productId: undefined, group: "reviews" },
    ]);
  });

  test("passes the position to continue from to the repository", () => {
    const { listFinishedWorkItems, queries } = setUp([]);
    const after = { finishedAt: new Date(0), number: 4 };

    listFinishedWorkItems({ limit: 8, productId: undefined, after });

    expect(queries).toEqual([{ limit: 9, productId: undefined, after }]);
  });

  test("passes the search words to the repository", () => {
    const { listFinishedWorkItems, queries } = setUp([]);

    listFinishedWorkItems({ limit: 8, productId: undefined, search: "csv" });

    expect(queries).toEqual([
      { limit: 9, productId: undefined, search: "csv" },
    ]);
  });

  test("returns no more items than the limit", () => {
    const { listFinishedWorkItems } = setUp(items(3));

    const page = listFinishedWorkItems({ limit: 2, productId: undefined });

    expect(page.items.map((item) => item.id)).toEqual(["id-1", "id-2"]);
  });

  test.each([
    ["more items than the limit", 3, true],
    ["as many items as the limit", 2, false],
    ["fewer items than the limit", 1, false],
  ])("tells whether more items follow (%s)", (_case, stored, expected) => {
    const { listFinishedWorkItems } = setUp(items(stored));

    const page = listFinishedWorkItems({ limit: 2, productId: undefined });

    expect(page.hasMore).toBe(expected);
  });

  test("reads the runs of the returned items only", () => {
    const { listFinishedWorkItems, runQueries } = setUp(items(3));

    listFinishedWorkItems({ limit: 2, productId: undefined });

    expect(runQueries).toEqual([["id-1", "id-2"]]);
  });

  test("attaches the latest run and no start blocker", () => {
    const { listFinishedWorkItems } = setUp([SUMMARY], [RUN]);

    const page = listFinishedWorkItems({ limit: 50, productId: undefined });

    expect(page.items).toEqual([
      {
        ...SUMMARY,
        run: RUN,
        startBlocker: null,
        changeRequestQueued: false,
        pullRequestConflicting: false,
        pullRequestCiFailed: false,
        issueChanged: false,
        postMergeProblem: null,
        childrenProgress: null,
        splitParent: false,
        parent: null,
        inputState: null,
        findingFixWait: null,
        continuationWait: null,
        findingFixOrigin: null,
        blockedBy: [],
        factoryWait: null,
        riskTier: null,
        stopResume: "none",
      },
    ]);
  });

  test("tells the parent that was split into children", () => {
    const { listFinishedWorkItems } = setUp(items(2), [], ["id-2"]);

    const page = listFinishedWorkItems({ limit: 50, productId: undefined });

    expect(page.items.map((item) => item.splitParent)).toEqual([false, true]);
  });

  test("gives no run to an item without one", () => {
    const { listFinishedWorkItems } = setUp([SUMMARY]);

    const page = listFinishedWorkItems({ limit: 50, productId: undefined });

    expect(page.items.map((item) => item.run)).toEqual([null]);
  });
});
