import { describe, expect, test } from "bun:test";

import type { CurrentCiFailure } from "@/server/application/current-ci-repair";
import type { FactoryStop } from "@/server/application/factory-stops";
import { createListWorkItems } from "@/server/application/list-work-items";
import type { ProductListItem } from "@/server/application/ports/product-repository";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { SplitChildLink } from "@/server/application/ports/work-item-split-repository";
import { createPullRequestWaits } from "@/server/application/pull-request-waits";
import {
  createStartBlocks,
  type StartBlocks,
} from "@/server/application/start-blocks";
import type { WorkItemLineage } from "@/server/application/work-item-lineage";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { FindingFixWait } from "@/server/domain/finding-fix-status";
import type {
  InputRequest,
  InputRequestFacts,
} from "@/server/domain/input-request";
import type { IssueChanges } from "@/server/domain/issue-change";
import type { PostMergeCi } from "@/server/domain/post-merge";
import type { StopResumeState } from "@/server/domain/run";
import type { StartBlocker } from "@/server/domain/start-blocker";
import type {
  WorkItemStatus,
  WorkItemSummary,
} from "@/server/domain/work-item";
import type { ChildState, SplitChild } from "@/server/domain/work-item-split";

const STARTED_AT = new Date("2026-12-01T09:00:00.000Z");
const CLOCK_NOW = new Date("2026-12-01T12:00:00.000Z");

const SUMMARY: WorkItemSummary = {
  id: "id-1",
  source: "ui",
  number: 1,
  title: "Add a work item",
  kind: "feature",
  status: "todo",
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
  startedAt: STARTED_AT,
  startSha: null,
  phase: "implementing",
  fixCount: 0,
  result: "running",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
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
  report: null,
  reportUnreadable: false,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  autoReviewReasons: null,
  targetSha: null,
  conflictHeadSha: null,
  placeKind: null,
};

function product(id: string, repositories: readonly string[]): ProductListItem {
  return { id, name: `Name of ${id}`, repositories };
}

// CI の失敗。状態と理由のほかは、一覧の行に使わない。
const CI_REPAIR: CurrentCiFailure = {
  id: "repair-1",
  workItemId: "id-1",
  originRunId: "run-1",
  headSha: "a".repeat(40),
  state: "detected",
  cause: null,
  reason: null,
  rerun: null,
  detectedAt: STARTED_AT,
  diagnosedAt: null,
  finishedAt: null,
  ciRunning: false,
};

// 止まりの事実。コミットしていない変更はない。
const FACTS: InputRequestFacts = {
  failedCheck: null,
  fixCount: 0,
  fixLimit: 2,
  activeMs: 1000,
  costUsd: 0.5,
  budgetUsd: 10,
  budgetLow: false,
  fixNotStarted: false,
  headSha: null,
  changes: { files: 0, additions: 0, deletions: 0, paths: [], omitted: 0 },
  uncommitted: { paths: [], omitted: 0 },
  reviewFlags: [],
};

// 開いた止まり。一覧の行は、止まりの種類(`stopKindOf`)のほかの中身を使わない。
function stopOf(
  workItemId: string,
  answeredAt: Date | null,
  overrides: Partial<InputRequest> = {},
): InputRequest {
  return {
    id: `input-of-${workItemId}`,
    workItemId,
    runId: "run-1",
    failureKind: "checks_failed",
    facts: null,
    factsUnreadable: true,
    brief: null,
    agentMessage: null,
    agentMessageTruncated: false,
    askedAt: STARTED_AT,
    note: null,
    answeredAt,
    answeredEntry: null,
    continuationRunId: null,
    closedAt: null,
    ...overrides,
  };
}

// 元の Issue の、知らせている変化。中身は、一覧の行の印に使わない。
const CHANGES: IssueChanges & { since: Date } = {
  bodyEditedAt: null,
  newComments: 1,
  latestCommentAt: STARTED_AT,
  since: STARTED_AT,
};

type Mark = NonNullable<ReturnType<StartBlocks["get"]>>;

const INVALID_CONFIG: Mark = {
  reason: "invalid_config",
  repository: "acme/web",
  issues: { items: [{ kind: "json" }], omitted: 0 },
};

// 本物の読み。どのタスクの PR にも、渡した状態のレビューのタスクが1つあるとする。
function waitsOf(reviewStatus: WorkItemStatus | undefined) {
  return createPullRequestWaits({
    ciRepair: () => undefined,
    workItems: { findById: () => undefined },
    products: { findById: () => undefined },
    runs: {
      listByWorkItem: () => [],
      listPaused: () => [],
      listLatest: () => new Map(),
    },
    pullRequests: { findByWorkItem: () => undefined },
    changeRequests: { findQueued: () => undefined },
    inputRequests: { findOpen: () => undefined },
    fixRereviews: { listByWorkItem: () => new Map() },
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    blocks: { get: () => undefined, reasonOf: () => undefined },
    findingHolds: { labelOf: () => undefined },
    reviewHold: () => false,
    reviewLinks: {
      reviewItemsOf: () => ({
        items:
          reviewStatus === undefined
            ? []
            : [
                {
                  ...SUMMARY,
                  id: "review-1",
                  number: 125,
                  kind: "review",
                  status: reviewStatus,
                  description: "",
                  productId: null,
                  updatedAt: STARTED_AT,
                },
              ],
        verified: true,
      }),
    },
    conflicts: { has: () => false, awaitsReview: () => false },
    findingFixes: { readWaitOf: () => null, handoffUndecided: () => false },
    cleanReviews: { postPending: () => false },
    automatedIdle: () => undefined,
    factoryStops: () => [],
    overlapOf: () => undefined,
    clock: { now: () => CLOCK_NOW },
    onError: () => undefined,
  });
}

function setUp(
  items: WorkItemSummary[],
  options: {
    readonly runs?: ReadonlyMap<string, Run>;
    readonly products?: ProductListItem[];
    /** タスクの ID ごとの、着手の確かめが付けた印。 */
    readonly marks?: Readonly<Record<string, Mark>>;
    /** 印の置き場。確かめの印と待ちの印を、両方付けるときに渡す。省くと、`marks` から作る。 */
    readonly blocks?: StartBlocks;
    readonly finishedCounts?: ReadonlyMap<string | null, number>;
    /** 設計で分けたサブタスク。 */
    readonly splitChildren?: readonly (SplitChild & ChildState)[];
    /** 同じ親を持つサブタスク。タスクの ID がここにあれば、分けたサブタスクとする。 */
    readonly siblings?: readonly SplitChildLink[];
    /** 実行を始めていない修正依頼があるタスクの ID。 */
    readonly queuedItemIds?: readonly string[];
    /** PR が衝突している印を持つ、PR を作った実行の ID。 */
    readonly conflictingRunIds?: readonly string[];
    /** まだ片づいていない CI の失敗を持つ、PR を作った実行の ID と、その失敗の状態と理由。 */
    readonly ciRepairs?: Readonly<
      Record<
        string,
        Pick<CurrentCiFailure, "state" | "reason"> &
          Partial<Pick<CurrentCiFailure, "ciRunning">>
      >
    >;
    /** 人の答えを待っている、開いた止まりのタスクの ID。 */
    readonly unansweredItemIds?: readonly string[];
    /** 上の止まりの、既定と違う値。タスクの ID で引く。 */
    readonly stops?: Readonly<Record<string, Partial<InputRequest>>>;
    /** 人が答えて、続きの実行を待っている止まりのタスクの ID。 */
    readonly queuedInputItemIds?: readonly string[];
    /** 元の Issue の変化を、知らせているとするタスクの ID。 */
    readonly changedItemIds?: readonly string[];
    /** マージのコミットの CI を待っているとするタスク。タスクの ID から、CI の結果と、マージを取り込んだ時刻。 */
    readonly mergeChecks?: Readonly<
      Record<
        string,
        { readonly ci: PostMergeCi | null; readonly mergedAt: Date }
      >
    >;
    /** 指摘の修正を待っているとする、レビューのタスクの ID と、その待ち。 */
    readonly findingFixWaits?: Readonly<Record<string, FindingFixWait>>;
    /** 指摘の修正を待っているとする、レビューのタスクの ID と、待っている相手の元のタスク。 */
    readonly findingFixOrigins?: Readonly<
      Record<string, { readonly id: string; readonly number: number }>
    >;
    /** どのタスクの PR にもあるとする、レビューのタスクの状態。省くと、レビューのタスクがない。 */
    readonly reviewStatus?: WorkItemStatus;
    /** 実行の記録を読むと、例外を投げるタスクの ID。 */
    readonly unreadableItemIds?: readonly string[];
    /** 今の PR で注意が必要な変更を含むとする、タスクの ID。 */
    readonly cautioned?: ReadonlySet<string>;
    /** ファクトリーが止まった後に、自分で再開するかを答える実行の ID と、その答え。 */
    readonly stopResumeStates?: ReadonlyMap<string, StopResumeState>;
    /** ファクトリー全体の理由。省くと、ない。 */
    readonly factoryStops?: readonly FactoryStop[];
    /** 指摘がなく、GitHub への投稿が片づくのを待っているとする、レビューのタスクの ID。 */
    readonly awaitingPostIds?: readonly string[];
    /** タスクが属する仕事。省くと、どのタスクも、それだけで1つの仕事である。 */
    readonly lineageOf?: WorkItemLineage;
  } = {},
) {
  const runQueries: (readonly string[])[] = [];
  const childStateQueries: (readonly string[])[] = [];
  const cautionQueries: (readonly string[])[] = [];
  const itemRunQueries: string[] = [];
  let changeReads = 0;
  const repository: Pick<
    WorkItemRepository,
    "listUnfinished" | "countFinished"
  > = {
    listUnfinished: () => items,
    countFinished: () => options.finishedCounts ?? new Map(),
  };
  const blocks: Pick<StartBlocks, "get" | "reasonOf"> = options.blocks ?? {
    get: (id) => options.marks?.[id],
    reasonOf: (id) => options.marks?.[id]?.reason,
  };
  const listWorkItems = createListWorkItems({
    repository,
    splits: {
      listChildStatesAmong: (parentIds) => {
        childStateQueries.push(parentIds);
        // 分けていない親は、写しに含めない(本物の保存先と同じ)。
        return new Map(
          parentIds.flatMap((parentId) => {
            const children = (options.splitChildren ?? []).filter(
              (child) => child.parentId === parentId,
            );
            return children.length === 0 ? [] : [[parentId, children]];
          }),
        );
      },
      listParentsAmong: (ids) =>
        new Set(
          (options.splitChildren ?? [])
            .map((child) => child.parentId)
            .filter((id) => ids.includes(id)),
        ),
      findParentOf: (id) =>
        options.siblings?.some((sibling) => sibling.id === id) === true
          ? "parent-1"
          : undefined,
      listChildLinks: () => options.siblings ?? [],
    },
    runs: {
      listLatest: (ids) => {
        runQueries.push(ids);
        return options.runs ?? new Map();
      },
      listCautioned: (ids) => {
        cautionQueries.push(ids);
        return options.cautioned ?? new Set();
      },
      listByWorkItem: (id) => {
        itemRunQueries.push(id);
        if (options.unreadableItemIds?.includes(id) === true) {
          throw new Error("invalid row");
        }
        return [{ ...RUN, workItemId: id, prNumber: 7 }];
      },
    },
    products: { list: () => options.products ?? [] },
    changeRequests: {
      listQueued: () =>
        (options.queuedItemIds ?? []).map((workItemId) => ({
          id: `request-of-${workItemId}`,
          workItemId,
          originRunId: "run-1",
          entries: [
            {
              id: "entry-1",
              kind: "screen" as const,
              github: null,
              body: "Rename the helper",
              reply: null,
            },
          ],
          requestedAt: STARTED_AT,
          runId: null,
          withdrawnAt: null,
        })),
    },
    inputRequests: {
      listUnanswered: () =>
        (options.unansweredItemIds ?? []).map((id) =>
          stopOf(id, null, options.stops?.[id]),
        ),
      listAnswered: () =>
        (options.queuedInputItemIds ?? []).map((id) => stopOf(id, STARTED_AT)),
    },
    blocks,
    conflicts: {
      has: (id) => options.conflictingRunIds?.includes(id) ?? false,
    },
    ciRepair: (originRunId) => {
      const repair = options.ciRepairs?.[originRunId];
      return repair === undefined ? undefined : { ...CI_REPAIR, ...repair };
    },
    findingFixes: {
      waitingOf: ({ id, status }) => {
        const wait =
          status === "reported" ? options.findingFixWaits?.[id] : undefined;
        return wait === undefined
          ? null
          : { wait, origin: options.findingFixOrigins?.[id] ?? null };
      },
    },
    pullRequestWaits: waitsOf(options.reviewStatus),
    cleanReviews: {
      awaitsPost: (id) => options.awaitingPostIds?.includes(id) ?? false,
    },
    lineageOf: options.lineageOf ?? (() => ({ parent: null, origin: null })),
    postMerge: {
      listChecking: () =>
        Object.entries(options.mergeChecks ?? {}).map(
          ([workItemId, check]) => ({
            runId: `run-of-${workItemId}`,
            workItemId,
            repository: "acme/web",
            prNumber: 7,
            mergeCommitSha: "e".repeat(40),
            ...check,
          }),
        ),
    },
    stopResumes: () => options.stopResumeStates ?? new Map(),
    factoryStops: () => options.factoryStops ?? [],
    clock: { now: () => CLOCK_NOW },
    issues: {
      listChanges: () => {
        changeReads += 1;
        return new Map(
          (options.changedItemIds ?? []).map((id) => [id, CHANGES] as const),
        );
      },
    },
  });
  return Object.assign(listWorkItems, {
    runQueries,
    childStateQueries,
    cautionQueries,
    itemRunQueries,
    changeReads: () => changeReads,
  });
}

describe("createListWorkItems", () => {
  test("tells whose turn an item is, with the stops that the factory resumes itself left out", () => {
    const paused = (id: string): Run => ({
      ...RUN,
      id: `run-of-${id}`,
      workItemId: id,
      result: "paused",
      pauseReason: "factory_stopped",
    });
    const listWorkItems = setUp(
      [
        { ...SUMMARY, id: "failed", status: "failed" },
        { ...SUMMARY, id: "queued", status: "todo" },
        { ...SUMMARY, id: "resumes", status: "paused" },
        { ...SUMMARY, id: "gave-up", status: "paused" },
      ],
      {
        runs: new Map([
          ["resumes", paused("resumes")],
          ["gave-up", paused("gave-up")],
        ]),
        stopResumeStates: new Map([["run-of-resumes", "will_resume"]]),
      },
    );

    expect(listWorkItems().items.map((item) => item.turn)).toEqual([
      "failure",
      null,
      null,
      "failure",
    ]);
  });

  test("makes no turn of a clean review that only waits for its post", () => {
    const review: WorkItemSummary = {
      ...SUMMARY,
      kind: "review",
      status: "reported",
    };
    const listWorkItems = setUp(
      [
        { ...review, id: "clean" },
        { ...review, id: "findings" },
      ],
      { awaitingPostIds: ["clean"] },
    );

    expect(listWorkItems().items.map((item) => item.turn)).toEqual([
      null,
      "report",
    ]);
  });

  test("tells the work that an item belongs to", () => {
    const parent = {
      id: "parent",
      number: 9,
      title: "Rework the shop",
      status: "awaiting_children",
    } as const;
    const listWorkItems = setUp([SUMMARY], {
      lineageOf: () => ({ parent, origin: null }),
    });

    expect(listWorkItems().items[0]).toMatchObject({ parent, origin: null });
  });

  test("counts the children of a parent that waits for them, with the ones in the trash", () => {
    const child = (
      childId: string,
      order: number,
      state: ChildState,
    ): SplitChild & ChildState => ({
      childId,
      parentId: "id-1",
      order,
      dependsOn: [],
      criteria: [order],
      ...state,
    });
    const listWorkItems = setUp(
      [
        { ...SUMMARY, status: "awaiting_children" },
        { ...SUMMARY, id: "id-2", status: "failed" },
      ],
      {
        splitChildren: [
          child("id-2", 1, { status: "failed", deleted: false }),
          child("id-3", 2, { status: "done", deleted: false }),
          child("id-4", 3, { status: "done", deleted: true }),
        ],
      },
    );

    expect(listWorkItems().items.map((item) => item.childrenProgress)).toEqual([
      { done: 1, total: 3, stalled: true, trashed: true },
      null,
    ]);
  });

  test("links the sub-items of a waiting parent, without the ones in the trash", () => {
    const sibling = (number: number, deleted: boolean): SplitChildLink => ({
      id: `id-${number}`,
      number,
      title: `Part ${number}`,
      status: "done",
      order: number,
      dependsOn: [],
      deleted,
      costUsd: 1,
    });
    const listWorkItems = setUp(
      [
        { ...SUMMARY, status: "awaiting_children" },
        { ...SUMMARY, id: "id-9", status: "failed" },
      ],
      { siblings: [sibling(2, false), sibling(3, true)] },
    );

    expect(listWorkItems().items.map((item) => item.children)).toEqual([
      [{ id: "id-2", number: 2, title: "Part 2", status: "done" }],
      null,
    ]);
  });

  test("reads the children of all the waiting parents at once", () => {
    const listWorkItems = setUp([
      { ...SUMMARY, status: "awaiting_children" },
      { ...SUMMARY, id: "id-2", status: "todo" },
      { ...SUMMARY, id: "id-3", status: "awaiting_children" },
    ]);

    listWorkItems();

    expect(listWorkItems.childStateQueries).toEqual([["id-1", "id-3"]]);
    expect(listWorkItems().items[0]?.childrenProgress).toEqual({
      done: 0,
      total: 0,
      stalled: false,
      trashed: false,
    });
  });

  test("tells the parent that was split into children", () => {
    const listWorkItems = setUp(
      [
        { ...SUMMARY, status: "awaiting_children" },
        { ...SUMMARY, id: "id-2", status: "todo" },
      ],
      {
        splitChildren: [
          {
            childId: "id-2",
            parentId: "id-1",
            order: 1,
            dependsOn: [],
            criteria: [1],
            status: "todo",
            deleted: false,
          },
        ],
      },
    );

    expect(listWorkItems().items.map((item) => item.splitParent)).toEqual([
      true,
      false,
    ]);
  });

  test("gives the start blocker that the start check marked", () => {
    const listWorkItems = setUp(
      [{ ...SUMMARY, effectiveProductId: "product-a" }],
      {
        products: [product("product-a", ["acme/web"])],
        marks: { "id-1": { reason: "missing_config", repository: "acme/web" } },
      },
    );

    expect(listWorkItems().items[0]?.startBlocker).toBe("missing_config");
  });

  test("names the repository the item uses", () => {
    const listWorkItems = setUp(
      [{ ...SUMMARY, effectiveProductId: "p", repository: "acme/api" }],
      { products: [product("p", ["acme/web", "acme/api"])] },
    );

    expect(listWorkItems().items[0]?.effectiveRepository).toBe("acme/api");
  });

  test("returns the summaries with no run and no blocker", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "failed" }]);

    const result = listWorkItems();

    expect(result.items).toEqual([
      {
        ...SUMMARY,
        status: "failed",
        run: null,
        effectiveRepository: null,
        startBlocker: null,
        changeRequestQueued: false,
        pullRequestConflicting: false,
        pullRequestCiFailed: false,
        issueChanged: false,
        postMergeProblem: null,
        childrenProgress: null,
        children: null,
        splitParent: false,
        inputState: null,
        stopKind: null,
        findingFixWait: null,
        continuationWait: null,
        findingFixOrigin: null,
        blockedBy: [],
        factoryWait: null,
        cautioned: false,
        stopResume: "none",
        turn: "failure",
        parent: null,
        origin: null,
      },
    ]);
  });

  describe("the items that block a child", () => {
    const sibling = (
      order: number,
      status: WorkItemStatus,
      dependsOn: readonly number[] = [],
    ): SplitChildLink => ({
      id: `id-${order}`,
      number: order + 100,
      title: `Child ${order}`,
      status,
      order,
      dependsOn,
      deleted: false,
      costUsd: 0,
    });
    // 着手できるタスクに、前のサブタスクを待つ印を付ける。`waits` を偽にすると、付けない。
    const blockedByOf = (
      siblings: readonly SplitChildLink[] | undefined,
      waits = true,
    ) => {
      const blocks = createStartBlocks();
      if (waits) blocks.setWait("id-1", "predecessor_unmerged");
      const listWorkItems = setUp([{ ...SUMMARY, effectiveProductId: "p" }], {
        blocks,
        products: [product("p", ["acme/web"])],
        ...(siblings === undefined ? {} : { siblings }),
      });
      return listWorkItems().items[0]?.blockedBy;
    };

    test("are the numbers of the siblings whose pull requests are not merged", () => {
      expect(
        blockedByOf([
          sibling(1, "todo", [2, 3, 4]),
          sibling(2, "done"),
          sibling(3, "in_review"),
          sibling(4, "todo"),
        ]),
      ).toEqual([103, 104]);
    });

    test("are none for a child without the mark of the wait", () => {
      expect(
        blockedByOf([sibling(1, "todo", [2]), sibling(2, "in_review")], false),
      ).toEqual([]);
    });

    test("are none when the split was removed after the mark was set", () => {
      expect(blockedByOf(undefined)).toEqual([]);
    });
  });

  test("tells an item whose Issue has a change that is still pending", () => {
    const listWorkItems = setUp([SUMMARY], { changedItemIds: ["id-1"] });

    expect(listWorkItems().items[0]?.issueChanged).toBe(true);
  });

  test("tells no change for an item whose Issue has none", () => {
    const listWorkItems = setUp([SUMMARY], { changedItemIds: ["id-2"] });

    expect(listWorkItems().items[0]?.issueChanged).toBe(false);
  });

  test("tells the change whatever the status of the item is", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "in_review" }], {
      changedItemIds: ["id-1"],
    });

    expect(listWorkItems().items[0]?.issueChanged).toBe(true);
  });

  test("tells no change for an item that is finished", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "done" }], {
      changedItemIds: ["id-1"],
    });

    expect(listWorkItems().items[0]?.issueChanged).toBe(false);
  });

  test("tells a failed CI of an item that waits for the CI", () => {
    const listWorkItems = setUp([SUMMARY], {
      mergeChecks: { "id-1": { ci: "failed", mergedAt: CLOCK_NOW } },
    });

    expect(listWorkItems().items[0]?.postMergeProblem).toBe("ci_failed");
  });

  test("tells a CI that did not finish three hours after the merge", () => {
    const listWorkItems = setUp([SUMMARY], {
      mergeChecks: {
        "id-1": {
          ci: null,
          mergedAt: new Date(CLOCK_NOW.getTime() - 3 * 60 * 60 * 1000),
        },
      },
    });

    expect(listWorkItems().items[0]?.postMergeProblem).toBe("ci_pending");
  });

  test("tells no problem for an item that only waits for the CI", () => {
    const listWorkItems = setUp([SUMMARY], {
      mergeChecks: { "id-1": { ci: null, mergedAt: CLOCK_NOW } },
    });

    expect(listWorkItems().items[0]?.postMergeProblem).toBeNull();
  });

  test("tells no problem for an item that has none", () => {
    const listWorkItems = setUp([SUMMARY], {
      mergeChecks: { "id-2": { ci: "failed", mergedAt: CLOCK_NOW } },
    });

    expect(listWorkItems().items[0]?.postMergeProblem).toBeNull();
  });

  test("reads the changes once for all of the items", () => {
    const listWorkItems = setUp(
      [SUMMARY, { ...SUMMARY, id: "id-2" }, { ...SUMMARY, id: "id-3" }],
      { changedItemIds: ["id-1", "id-3"] },
    );

    listWorkItems();

    expect(listWorkItems.changeReads()).toBe(1);
  });

  test("tells a review that waits for the fix of its findings", () => {
    const listWorkItems = setUp(
      [{ ...SUMMARY, kind: "review", status: "reported" }],
      { findingFixWaits: { "id-1": "fix_queued" } },
    );

    expect(listWorkItems().items[0]?.findingFixWait).toBe("fix_queued");
  });

  test("tells the origin item that a review waits for", () => {
    const listWorkItems = setUp(
      [{ ...SUMMARY, kind: "review", status: "reported" }],
      {
        findingFixWaits: { "id-1": "fix_running" },
        findingFixOrigins: { "id-1": { id: "origin", number: 125 } },
      },
    );

    expect(listWorkItems().items[0]?.findingFixOrigin).toEqual({
      id: "origin",
      number: 125,
    });
  });

  test("tells no origin for a review that waits for nothing", () => {
    const listWorkItems = setUp([
      { ...SUMMARY, kind: "review", status: "reported" },
    ]);

    expect(listWorkItems().items[0]?.findingFixOrigin).toBeNull();
  });

  test("tells no wait for a review that is not reported", () => {
    const listWorkItems = setUp(
      [{ ...SUMMARY, kind: "review", status: "todo" }],
      { findingFixWaits: { "id-1": "fix_queued" } },
    );

    expect(listWorkItems().items[0]?.findingFixWait).toBeNull();
  });

  test("does not ask for the wait of an item that is not a review", () => {
    const listWorkItems = setUp(
      [{ ...SUMMARY, kind: "investigation", status: "reported" }],
      { findingFixWaits: { "id-1": "fix_queued" } },
    );

    expect(listWorkItems().items[0]?.findingFixWait).toBeNull();
  });

  test("asks for the wait with the latest run of the review", () => {
    const asked: (string | null)[] = [];
    const listWorkItems = createListWorkItems({
      repository: {
        listUnfinished: () => [
          { ...SUMMARY, kind: "review", status: "reported" },
        ],
        countFinished: () => new Map(),
      },
      splits: {
        listChildStatesAmong: () => new Map(),
        listParentsAmong: () => new Set(),
        findParentOf: () => undefined,
        listChildLinks: () => [],
      },
      runs: {
        listLatest: () => new Map([["id-1", RUN]]),
        listCautioned: () => new Set(),
        listByWorkItem: () => [],
      },
      products: { list: () => [] },
      changeRequests: { listQueued: () => [] },
      inputRequests: { listUnanswered: () => [], listAnswered: () => [] },
      blocks: { get: () => undefined, reasonOf: () => undefined },
      conflicts: { has: () => false },
      ciRepair: () => undefined,
      findingFixes: {
        waitingOf: ({ runId }) => {
          asked.push(runId);
          return null;
        },
      },
      pullRequestWaits: waitsOf(undefined),
      issues: { listChanges: () => new Map() },
      postMerge: { listChecking: () => [] },
      stopResumes: () => new Map(),
      factoryStops: () => [],
      cleanReviews: { awaitsPost: () => false },
      lineageOf: () => ({ parent: null, origin: null }),
      clock: { now: () => CLOCK_NOW },
    });

    listWorkItems();

    expect(asked).toEqual(["run-1"]);
  });

  test("tells the review that a pull request waits for", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "in_review" }], {
      reviewStatus: "running",
    });

    expect(listWorkItems().items[0]?.factoryWait).toEqual({
      reason: "reviewing",
      reviewNumber: 125,
    });
  });

  test("tells no wait of an item that is not in review", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "failed" }], {
      reviewStatus: "running",
    });

    expect(listWorkItems().items[0]?.factoryWait).toBeNull();
  });

  test("does not read the runs of an item that is not in review", () => {
    const listWorkItems = setUp([
      { ...SUMMARY, status: "in_review" },
      { ...SUMMARY, id: "id-2", status: "failed" },
      { ...SUMMARY, id: "id-3", kind: "review", status: "reported" },
    ]);

    listWorkItems();

    expect(listWorkItems.itemRunQueries).toEqual(["id-1"]);
  });

  test("keeps an item whose runs cannot be read in the turn of the person, and returns the others", () => {
    const listWorkItems = setUp(
      [
        { ...SUMMARY, status: "in_review" },
        { ...SUMMARY, id: "id-2", status: "in_review" },
      ],
      { unreadableItemIds: ["id-1"], reviewStatus: "running" },
    );

    expect(
      listWorkItems().items.map((item) => [item.id, item.factoryWait]),
    ).toEqual([
      ["id-1", null],
      ["id-2", { reason: "reviewing", reviewNumber: 125 }],
    ]);
  });

  test("tells that the pull request of an item in review needs caution", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "in_review" }], {
      cautioned: new Set(["id-1"]),
    });

    expect(listWorkItems().items[0]?.cautioned).toBe(true);
  });

  test("tells no caution when the pull request has none", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "in_review" }]);

    expect(listWorkItems().items[0]?.cautioned).toBe(false);
  });

  test("reads the cautions of the items in review only, at once", () => {
    const listWorkItems = setUp([
      { ...SUMMARY, status: "in_review" },
      { ...SUMMARY, id: "id-2", status: "failed" },
      { ...SUMMARY, id: "id-3", status: "in_review" },
    ]);

    listWorkItems();

    expect(listWorkItems.cautionQueries).toEqual([["id-1", "id-3"]]);
  });

  test("tells an item that waits for an answer", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "awaiting_input" }], {
      unansweredItemIds: ["id-1"],
    });

    expect(listWorkItems().items[0]?.inputState).toBe("unanswered");
  });

  test.each([
    ["at the start commit", "a".repeat(40), "settled"],
    ["past the start commit", "b".repeat(40), "stuck"],
  ] as const)(
    "tells a stop that says the work was done already, left %s",
    (_case, headSha, kind) => {
      const listWorkItems = setUp([{ ...SUMMARY, status: "awaiting_input" }], {
        runs: new Map([["id-1", { ...RUN, startSha: "a".repeat(40) }]]),
        unansweredItemIds: ["id-1"],
        stops: {
          "id-1": {
            failureKind: "no_commits",
            facts: { ...FACTS, headSha },
            brief: {
              kind: "settled",
              headline: "済んでいた",
              facts: [],
              questions: [],
            },
          },
        },
      });

      expect(listWorkItems().items[0]?.stopKind).toBe(kind);
    },
  );

  test.each([
    ["the stop has no brief", ["id-1"]],
    ["the item has no open stop", []],
  ])("tells no kind when %s", (_case, unansweredItemIds) => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "awaiting_input" }], {
      unansweredItemIds,
    });

    expect(listWorkItems().items[0]?.stopKind).toBeNull();
  });

  test("tells an item that a person answered and that waits for a slot", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "awaiting_input" }], {
      queuedInputItemIds: ["id-1"],
    });

    expect(listWorkItems().items[0]?.inputState).toBe("queued");
  });

  test("tells the denied repository before the overlap of an item whose continuation the factory holds", () => {
    const blocks = createStartBlocks();
    blocks.set("id-1", { reason: "no_push", repository: "acme/web" });
    blocks.setWait("id-1", "repository_busy");
    const listWorkItems = setUp([{ ...SUMMARY, status: "awaiting_input" }], {
      queuedInputItemIds: ["id-1"],
      factoryStops: ["held"],
      blocks,
    });

    expect(listWorkItems().items[0]?.startBlocker).toBe("no_push");
  });

  test("tells why an answered item does not go on yet", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "awaiting_input" }], {
      queuedInputItemIds: ["id-1"],
      factoryStops: ["held"],
    });

    expect(listWorkItems().items[0]?.continuationWait).toBe("held");
  });

  test("tells no wait of the factory while nobody answered", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "awaiting_input" }], {
      unansweredItemIds: ["id-1"],
      factoryStops: ["held"],
    });

    expect(listWorkItems().items[0]?.continuationWait).toBeNull();
  });

  test.each([
    ["after the resume", CLOCK_NOW, "update_pending"],
    ["before the resume", null, null],
  ] as const)(
    "tells why a paused item does not go on yet only %s",
    (_case, resumeRequestedAt, expected) => {
      const listWorkItems = setUp([{ ...SUMMARY, status: "paused" }], {
        runs: new Map([
          ["id-1", { ...RUN, result: "paused", resumeRequestedAt }],
        ]),
        factoryStops: ["update_pending"],
      });

      expect(listWorkItems().items[0]?.continuationWait).toBe(expected);
    },
  );

  test("tells no state for an item that waits for input without an open stop", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "awaiting_input" }]);

    expect(listWorkItems().items[0]?.inputState).toBeNull();
  });

  test("tells no state for an item that does not wait for input", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "failed" }], {
      unansweredItemIds: ["id-1"],
    });

    expect(listWorkItems().items[0]?.inputState).toBeNull();
  });

  test.each<StopResumeState>(["will_resume", "gave_up"])(
    "tells the state of a paused item whose run stopped with the factory (%s)",
    (state) => {
      const listWorkItems = setUp([{ ...SUMMARY, status: "paused" }], {
        runs: new Map([["id-1", RUN]]),
        stopResumeStates: new Map([["run-1", state]]),
      });

      expect(listWorkItems().items[0]?.stopResume).toBe(state);
    },
  );

  test("tells no resume for an item whose run the factory does not answer for", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "paused" }], {
      runs: new Map([["id-1", RUN]]),
    });

    expect(listWorkItems().items[0]?.stopResume).toBe("none");
  });

  test("tells no resume for an item without a run", () => {
    const listWorkItems = setUp([SUMMARY], {
      stopResumeStates: new Map([["run-1", "will_resume"]]),
    });

    expect(listWorkItems().items[0]?.stopResume).toBe("none");
  });

  test("attaches the latest run of each item", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "running" }], {
      runs: new Map([["id-1", RUN]]),
    });

    expect(listWorkItems().items.map((item) => item.run)).toEqual([RUN]);
  });

  test.each<[string, Partial<Run>]>([
    ["failed", { result: "failed", failureKind: "branch_diverged" }],
    ["canceled", { result: "canceled" }],
  ])(
    "keeps an item in review in review when its latest run is a %s revision run",
    (_case, changes) => {
      const revision: Run = {
        ...RUN,
        id: "run-2",
        originRunId: "run-1",
        ...changes,
      };
      const listWorkItems = setUp([{ ...SUMMARY, status: "in_review" }], {
        runs: new Map([["id-1", revision]]),
      });

      const [item] = listWorkItems().items;

      expect([item?.status, item?.run]).toEqual(["in_review", revision]);
    },
  );

  test("reads the latest runs of the listed items only", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "running" }]);

    listWorkItems();

    expect(listWorkItems.runQueries).toEqual([["id-1"]]);
  });

  test("adds up the finished items of every product", () => {
    const listWorkItems = setUp([], {
      finishedCounts: new Map<string | null, number>([
        ["p", 3],
        [null, 2],
      ]),
    });

    expect(listWorkItems().doneCount).toBe(5);
  });

  test("counts the finished items of each product without the undecided ones", () => {
    const listWorkItems = setUp([], {
      finishedCounts: new Map<string | null, number>([
        ["p", 3],
        [null, 2],
      ]),
    });

    expect([...listWorkItems().doneCountByProduct]).toEqual([["p", 3]]);
  });

  test.each<
    [
      string,
      Partial<WorkItemSummary>,
      ProductListItem[],
      Readonly<Record<string, Mark>>,
      StartBlocker | null,
    ]
  >([
    ["no product", {}, [], {}, "no_product"],
    [
      "deleted product",
      { effectiveProductId: null },
      [product("p", ["acme/web"])],
      {},
      "no_product",
    ],
    [
      "product without repositories",
      { effectiveProductId: "p" },
      [product("p", [])],
      {},
      "no_repository",
    ],
    [
      "several repositories and none chosen",
      { effectiveProductId: "p" },
      [product("p", ["acme/web", "acme/api"])],
      {},
      "repository_not_chosen",
    ],
    [
      "chosen repository that was removed",
      { effectiveProductId: "p", repository: "acme/gone" },
      [product("p", ["acme/web", "acme/api"])],
      {},
      "repository_not_chosen",
    ],
    [
      "missing config",
      { effectiveProductId: "p" },
      [product("p", ["acme/web"])],
      { "id-1": { reason: "missing_config", repository: "acme/web" } },
      "missing_config",
    ],
    [
      "invalid config",
      { effectiveProductId: "p" },
      [product("p", ["acme/web"])],
      { "id-1": INVALID_CONFIG },
      "invalid_config",
    ],
    [
      "ready to start",
      { effectiveProductId: "p", repository: "acme/api" },
      [product("p", ["acme/web", "acme/api"])],
      {},
      null,
    ],
  ])(
    "gives the start blocker of a waiting item (%s)",
    (_case, overrides, products, marks, expected) => {
      const listWorkItems = setUp([{ ...SUMMARY, ...overrides }], {
        products,
        marks,
      });

      expect(listWorkItems().items.map((item) => item.startBlocker)).toEqual([
        expected,
      ]);
    },
  );

  // 誤りの場所は詳細の画面だけが出すので、一覧の応答を太らせない。
  test("leaves out the config issues of an invalid config", () => {
    const listWorkItems = setUp([{ ...SUMMARY, effectiveProductId: "p" }], {
      products: [product("p", ["acme/web"])],
      marks: { "id-1": INVALID_CONFIG },
    });

    expect(listWorkItems().items.map((item) => "configIssues" in item)).toEqual(
      [false],
    );
  });

  test("marks only the items that have a queued change request", () => {
    const listWorkItems = setUp(
      [
        { ...SUMMARY, id: "id-1", status: "in_review" },
        { ...SUMMARY, id: "id-2", number: 2, status: "in_review" },
      ],
      { queuedItemIds: ["id-2"] },
    );

    expect(
      listWorkItems().items.map((item) => item.changeRequestQueued),
    ).toEqual([false, true]);
  });

  test("marks an item in review whose pull request conflicts", () => {
    const listWorkItems = setUp(
      [
        { ...SUMMARY, id: "id-1", status: "in_review" },
        { ...SUMMARY, id: "id-2", number: 2, status: "in_review" },
      ],
      {
        runs: new Map([
          ["id-1", RUN],
          ["id-2", { ...RUN, id: "run-2", workItemId: "id-2" }],
        ]),
        conflictingRunIds: ["run-2"],
      },
    );

    expect(
      listWorkItems().items.map((item) => item.pullRequestConflicting),
    ).toEqual([false, true]);
  });

  test("marks an item in review by the run that made the pull request when a revision run is the latest", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "in_review" }], {
      runs: new Map([["id-1", { ...RUN, id: "run-2", originRunId: "run-1" }]]),
      conflictingRunIds: ["run-1"],
    });

    expect(
      listWorkItems().items.map((item) => item.pullRequestConflicting),
    ).toEqual([true]);
  });

  test("does not mark an item whose pull request was closed and made again", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "in_review" }], {
      runs: new Map([["id-1", { ...RUN, id: "run-3" }]]),
      conflictingRunIds: ["run-1"],
    });

    expect(
      listWorkItems().items.map((item) => item.pullRequestConflicting),
    ).toEqual([false]);
  });

  test("does not mark an item in review that has no run", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "in_review" }], {
      conflictingRunIds: ["run-1"],
    });

    expect(
      listWorkItems().items.map((item) => item.pullRequestConflicting),
    ).toEqual([false]);
  });

  test("does not mark a reported investigation, which shares the section of the items in review", () => {
    const listWorkItems = setUp(
      [
        { ...SUMMARY, id: "id-1", status: "in_review" },
        {
          ...SUMMARY,
          id: "id-2",
          number: 2,
          kind: "investigation",
          status: "reported",
        },
      ],
      {
        runs: new Map([
          ["id-1", RUN],
          ["id-2", { ...RUN, id: "run-2", workItemId: "id-2" }],
        ]),
        conflictingRunIds: ["run-1", "run-2"],
      },
    );

    expect(
      listWorkItems().items.map((item) => item.pullRequestConflicting),
    ).toEqual([true, false]);
  });

  test("does not mark an item that left review while its conflict mark remains", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "running" }], {
      runs: new Map([["id-1", RUN]]),
      conflictingRunIds: ["run-1"],
    });

    expect(
      listWorkItems().items.map((item) => item.pullRequestConflicting),
    ).toEqual([false]);
  });

  test.each([
    ["a hold that a person solves", "detected", "auto_run_off", false, true],
    ["a failure given up", "gave_up", "cause_undecided", false, true],
    ["a CI that runs again", "gave_up", "cause_undecided", true, false],
    [
      "a hold that the factory solves",
      "detected",
      "review_pending",
      false,
      false,
    ],
    ["a failure just found", "detected", null, false, false],
  ] as const)(
    "tells whether a person has to move the failed CI (%s)",
    (_case, state, reason, ciRunning, expected) => {
      const listWorkItems = setUp([{ ...SUMMARY, status: "in_review" }], {
        runs: new Map([
          ["id-1", { ...RUN, id: "run-2", originRunId: "run-1" }],
        ]),
        ciRepairs: { "run-1": { state, reason, ciRunning } },
      });

      expect(listWorkItems().items[0]?.pullRequestCiFailed).toBe(expected);
    },
  );

  test("tells no failed CI of an item without one", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "in_review" }], {
      runs: new Map([["id-1", RUN]]),
    });

    expect(listWorkItems().items[0]?.pullRequestCiFailed).toBe(false);
  });

  test("tells no failed CI of an item that left review", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "running" }], {
      runs: new Map([["id-1", RUN]]),
      ciRepairs: { "run-1": { state: "gave_up", reason: "cause_undecided" } },
    });

    expect(listWorkItems().items[0]?.pullRequestCiFailed).toBe(false);
  });
});
