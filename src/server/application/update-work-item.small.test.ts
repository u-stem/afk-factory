import { describe, expect, test } from "bun:test";

import type { PullRequestTarget } from "@/server/application/ports/pull-request-intake-store";
import type { Run } from "@/server/application/ports/run-repository";
import type {
  WorkItemRepository,
  WorkItemUpdate,
} from "@/server/application/ports/work-item-repository";
import { createUpdateWorkItem } from "@/server/application/update-work-item";
import type { FlowPattern } from "@/server/domain/flow-pattern";
import type { InputRequest } from "@/server/domain/input-request";
import type { Product } from "@/server/domain/product";
import type { RunResult } from "@/server/domain/run";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-02T09:00:00.000Z");
const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [
    { id: "repository-api", fullName: "acme/api", githubId: null },
    { id: "repository-web", fullName: "acme/web", githubId: null },
  ],
  extension: null,
  workItemCount: 0,
};

const ITEM: WorkItem = {
  id: "item-a",
  source: "ui",
  number: 1,
  title: "Old title",
  kind: "feature",
  description: "Old body",
  productId: null,
  effectiveProductId: null,
  repository: null,
  status: "todo",
  position: 0,
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
};

const RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-a",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: NOW,
  startSha: "a".repeat(40),
  phase: "implementing",
  fixCount: 0,
  result: "canceled",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: NOW,
  activeMs: 0,
  costUsd: 0,
  sessionId: "session-1",
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: null,
  pausedAt: NOW,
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

// 開いた入力待ちの止まり。中身は、このテストでは読まれない。
const OPEN_STOP: InputRequest = {
  id: "input-1",
  workItemId: "item-a",
  runId: "run-1",
  failureKind: "checks_failed",
  facts: null,
  factsUnreadable: true,
  brief: null,
  agentMessage: null,
  agentMessageTruncated: false,
  askedAt: NOW,
  note: null,
  answeredAt: null,
  answeredEntry: null,
  continuationRunId: null,
  closedAt: null,
};

// 1件だけを持つ保存先と、読んだ回数を数える Clock で組み立てる。
// タスクがない保存先は `null` で表す。`undefined` を渡すと既定値の ITEM になってしまうため。
// `latestRunResult` は、タスクの最新の実行の結果。null なら、実行はない。
function setUp(
  stored: WorkItem | null = ITEM,
  latestRunResult: RunResult | null = null,
  newer: readonly Run[] = [],
  /** タスクに、開いた入力待ちの止まりがあるか。 */
  openStop = false,
  /** タスクの元の PR。省くと、PR から足したタスクではない。 */
  origin?: PullRequestTarget,
  /** 保存先にあるプロダクト。 */
  product: Product = PRODUCT,
  /** 最後の中止の、元の PR のための理由。PR のためでなければ、null。 */
  pullRequestCancelReason: "pr_closed" | "pr_taken" | null = null,
  /** ID で引ける、ほかのタスク。原因のタスクを引くのに使う。 */
  others: readonly WorkItem[] = [],
  /** 作業の依頼を、MCP の入口に任せているか。 */
  delegated = false,
  /** 要件と設計の承認を、MCP の入口に任せているか。 */
  documentsDelegated = true,
) {
  const updates: { id: string; values: WorkItemUpdate }[] = [];
  let readings = 0;
  const repository: WorkItemRepository = {
    add: () => {},
    listUnfinished: () => [],
    listFinished: () => [],
    countFinished: () => new Map(),
    findById: (id) =>
      [...others, ...(stored === null ? [] : [stored])].find(
        (item) => item.id === id,
      ),
    findIdByNumber: () => undefined,
    update: (id, values) => {
      updates.push({ id, values });
    },
    markDeleted: () => false,
    restore: () => false,
    purgeDeletedBefore: () => 0,
    move: () => "moved",
    setStatus: () => false,
    finish: () => false,
    listStartCandidates: () => [],
    countByStatus: () => 0,
    countUnfinishedBySource: () => 0,
    markPatternJudged: () => false,
    clearPatternJudged: () => false,
    chooseRoutedPattern: () => false,
    startRevision: () => false,
    parkForInput: () => false,
    startContinuation: () => false,
    redoGate: () => false,
    redoMockup: () => false,
    approveSplit: () => false,
    lastStatusChange: () => undefined,
    countOpenPullRequests: () => 0,
    listDefects: () => [],
  };
  const notified: string[] = [];
  const updateWorkItem = createUpdateWorkItem({
    workRequestsDelegated: () => delegated,
    documentApprovalDelegated: () => documentsDelegated,
    onJudgementWaiting: () => {
      notified.push("waiting");
    },
    repository,
    runs: {
      listByWorkItem: () => [
        ...newer,
        ...(latestRunResult === null
          ? []
          : [{ ...RUN, result: latestRunResult }]),
      ],
    },
    products: {
      findById: (id) => (id === product.id ? product : undefined),
    },
    pullRequests: {
      findByWorkItem: () => origin,
      pullRequestCancelReason: () => pullRequestCancelReason,
    },
    inputRequests: { findOpen: () => (openStop ? OPEN_STOP : undefined) },
    clock: {
      now: () => {
        readings += 1;
        return NOW;
      },
    },
  });
  return {
    updateWorkItem,
    updates,
    notified,
    readings: () => readings,
  };
}

describe("createUpdateWorkItem for an item that waits for input", () => {
  const WAITING = { ...ITEM, status: "awaiting_input" as const };

  test.each([
    ["title", { title: "Other" }],
    ["description", { description: "Other" }],
  ] as const)("rejects a new %s from the MCP entry", (field, changes) => {
    const { updateWorkItem } = setUp(WAITING);

    expect(updateWorkItem("item-a", changes, "mcp")).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field, code: "locked" }],
    });
  });

  test("writes nothing for a change that the MCP entry was refused", () => {
    const { updateWorkItem, updates } = setUp(WAITING);

    updateWorkItem("item-a", { title: "Other" }, "mcp");

    expect(updates).toEqual([]);
  });

  test.each(["human", undefined] as const)(
    "accepts a new title when the entry is %p",
    (entry) => {
      const { updateWorkItem } = setUp(WAITING);

      expect(updateWorkItem("item-a", { title: "Other" }, entry)).toEqual({
        ok: true,
      });
    },
  );

  test("accepts a new title from the MCP entry for an item that is not waiting", () => {
    const { updateWorkItem } = setUp({ ...ITEM, status: "failed" });

    expect(updateWorkItem("item-a", { title: "Other" }, "mcp")).toEqual({
      ok: true,
    });
  });
});

describe("createUpdateWorkItem for a proposal of the factory", () => {
  const PROPOSAL = {
    ...ITEM,
    source: "improvement" as const,
    status: "on_hold" as const,
  };

  test("rejects a new title from the MCP entry", () => {
    const { updateWorkItem } = setUp(PROPOSAL);

    expect(updateWorkItem("item-a", { title: "Other" }, "mcp")).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "title", code: "locked" }],
    });
  });

  test("rejects a new description from the MCP entry after the proposal is approved", () => {
    const { updateWorkItem } = setUp({ ...PROPOSAL, status: "todo" });

    expect(updateWorkItem("item-a", { description: "Other" }, "mcp")).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "description", code: "locked" }],
    });
  });

  test("writes nothing for a change that the MCP entry was refused", () => {
    const { updateWorkItem, updates } = setUp(PROPOSAL);

    updateWorkItem("item-a", { title: "Other" }, "mcp");

    expect(updates).toEqual([]);
  });

  test("accepts a new title from the screen and the CLI", () => {
    const { updateWorkItem } = setUp(PROPOSAL);

    expect(updateWorkItem("item-a", { title: "Other" }, "human")).toEqual({
      ok: true,
    });
  });
});

describe("createUpdateWorkItem for an item canceled from waiting for input", () => {
  const CANCELED = { ...ITEM, status: "canceled" as const };

  test("rejects a new title from the MCP entry while the stop is open", () => {
    const { updateWorkItem } = setUp(CANCELED, "failed", [], true);

    expect(updateWorkItem("item-a", { title: "Other" }, "mcp")).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "title", code: "locked" }],
    });
  });

  test("accepts a new title from the screen while the stop is open", () => {
    const { updateWorkItem } = setUp(CANCELED, "failed", [], true);

    expect(updateWorkItem("item-a", { title: "Other" }, "human")).toEqual({
      ok: true,
    });
  });

  test("accepts a new title from the MCP entry for an item canceled from failed", () => {
    const { updateWorkItem } = setUp(CANCELED, "failed");

    expect(updateWorkItem("item-a", { title: "Other" }, "mcp")).toEqual({
      ok: true,
    });
  });
});

describe("createUpdateWorkItem", () => {
  test("returns ok after a change", () => {
    const { updateWorkItem } = setUp();

    expect(updateWorkItem("item-a", { title: "New title" })).toEqual({
      ok: true,
    });
  });

  test("writes the changed values with the time from the clock", () => {
    const { updateWorkItem, updates } = setUp();

    updateWorkItem("item-a", { title: "  New title " });

    expect(updates).toEqual([
      {
        id: "item-a",
        values: {
          title: "New title",
          kind: "feature",
          description: "Old body",
          productId: null,
          repository: null,
          causedBy: null,
          pattern: null,
          patternChosenBy: null,
          patternReason: null,
          patternHardToUndo: null,
          patternJudgedAt: null,
          startAfter: null,
          recording: false,
          updatedAt: NOW,
          textUpdatedAt: NOW,
        },
      },
    ]);
  });

  test("writes the pattern that a person chose", () => {
    const { updateWorkItem, updates } = setUp();

    updateWorkItem("item-a", { pattern: "design_first" });

    expect(updates.map((update) => update.values.pattern)).toEqual([
      "design_first",
    ]);
  });

  test("records the human as the chooser of the pattern", () => {
    const { updateWorkItem, updates } = setUp();

    updateWorkItem("item-a", { pattern: "design_first" });

    expect(updates.map((update) => update.values.patternChosenBy)).toEqual([
      "human",
    ]);
  });

  test("writes the default pattern as the human choice even when nothing else changes", () => {
    const { updateWorkItem, updates } = setUp();

    updateWorkItem("item-a", { pattern: "implementation" });

    expect(updates.map((update) => update.values.patternChosenBy)).toEqual([
      "human",
    ]);
  });

  test("writes nothing when the human already chose the same pattern", () => {
    const { updateWorkItem, updates } = setUp({
      ...ITEM,
      patternChosenBy: "human",
    });

    updateWorkItem("item-a", { pattern: "implementation" });

    expect(updates).toEqual([]);
  });

  test("clears the choice of the factory when the title changes", () => {
    const { updateWorkItem, updates } = setUp({
      ...ITEM,
      pattern: "requirements_first",
      patternChosenBy: "factory",
      patternReason: "The done condition is unclear.",
      patternHardToUndo: null,
    });

    updateWorkItem("item-a", { title: "New title" });

    expect(
      updates.map(({ values }) => [
        values.pattern,
        values.patternChosenBy,
        values.patternReason,
      ]),
    ).toEqual([[null, null, null]]);
  });

  test("writes nothing when the same pattern is sent to an item that runs", () => {
    const { updateWorkItem, updates } = setUp(
      {
        ...ITEM,
        status: "running",
        pattern: "requirements_first",
        patternChosenBy: "factory",
      },
      "running",
    );

    updateWorkItem("item-a", { pattern: "requirements_first" });

    expect(updates).toEqual([]);
  });

  test("keeps the choice of the factory when the item runs", () => {
    const { updateWorkItem, updates } = setUp(
      {
        ...ITEM,
        status: "running",
        pattern: "requirements_first",
        patternChosenBy: "factory",
      },
      "running",
    );

    updateWorkItem("item-a", { title: "New title" });

    expect(updates.map((update) => update.values.patternChosenBy)).toEqual([
      "factory",
    ]);
  });

  test.each([["design_first"], ["implementation"], [null]] as const)(
    "refuses a pattern (%s) from the MCP entry",
    (pattern) => {
      const { updateWorkItem } = setUp();

      expect(updateWorkItem("item-a", { pattern }, "mcp")).toEqual({
        ok: false,
        reason: "invalid",
        errors: [{ field: "pattern", code: "locked" }],
      });
    },
  );

  test("writes nothing for a pattern from the MCP entry", () => {
    const { updateWorkItem, updates } = setUp();

    updateWorkItem("item-a", { pattern: "design_first" }, "mcp");

    expect(updates).toEqual([]);
  });

  describe("when the pattern returns to the factory", () => {
    const ISSUE_ITEM: WorkItem = {
      ...ITEM,
      source: "github_issue",
      pattern: "design_first",
      patternChosenBy: "human",
    };

    test("clears the choice of a human", () => {
      const { updateWorkItem, updates } = setUp(ISSUE_ITEM);

      updateWorkItem("item-a", { returnPatternToFactory: true });

      expect(
        updates.map(({ values }) => [
          values.pattern,
          values.patternChosenBy,
          values.patternReason,
          values.patternJudgedAt,
        ]),
      ).toEqual([[null, null, null, null]]);
    });

    test("moves the update time so that the factory judges the item again", () => {
      const { updateWorkItem, updates } = setUp(ISSUE_ITEM);

      updateWorkItem("item-a", { returnPatternToFactory: true });

      expect(updates.map(({ values }) => values.updatedAt)).toEqual([NOW]);
    });

    test("refuses a child that was split from a design", () => {
      const { updateWorkItem } = setUp({
        ...ISSUE_ITEM,
        source: "ui",
        splitChild: true,
      });

      expect(
        updateWorkItem("item-a", { returnPatternToFactory: true }),
      ).toEqual({
        ok: false,
        reason: "invalid",
        errors: [{ field: "returnPatternToFactory", code: "invalid_value" }],
      });
    });

    test("refuses the MCP entry", () => {
      const { updateWorkItem } = setUp(ISSUE_ITEM);

      expect(
        updateWorkItem("item-a", { returnPatternToFactory: true }, "mcp"),
      ).toEqual({
        ok: false,
        reason: "invalid",
        errors: [{ field: "returnPatternToFactory", code: "locked" }],
      });
    });

    test("refuses a running item", () => {
      const { updateWorkItem } = setUp({ ...ISSUE_ITEM, status: "running" });

      expect(
        updateWorkItem("item-a", { returnPatternToFactory: true }),
      ).toEqual({
        ok: false,
        reason: "invalid",
        errors: [{ field: "returnPatternToFactory", code: "locked" }],
      });
    });
  });

  test("refuses to change the pattern of a running item", () => {
    const { updateWorkItem, updates } = setUp({ ...ITEM, status: "running" });

    expect([
      updateWorkItem("item-a", { pattern: "design_first" }),
      updates,
    ]).toEqual([
      {
        ok: false,
        reason: "invalid",
        errors: [{ field: "pattern", code: "locked" }],
      },
      [],
    ]);
  });

  test("refuses to change the pattern of an item that was canceled in the middle of a run", () => {
    const { updateWorkItem } = setUp(
      { ...ITEM, status: "canceled" },
      "canceled",
    );

    expect(updateWorkItem("item-a", { pattern: "design_first" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "pattern", code: "locked" }],
    });
  });

  test("writes the sent product", () => {
    const { updateWorkItem, updates } = setUp();

    updateWorkItem("item-a", { productId: "product-a" });

    expect(updates.map((update) => update.values.productId)).toEqual([
      "product-a",
    ]);
  });

  test("rejects a product that is gone", () => {
    const { updateWorkItem } = setUp();

    expect(updateWorkItem("item-a", { productId: "product-x" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "productId", code: "invalid_value" }],
    });
  });

  test("writes the sent repository", () => {
    const { updateWorkItem, updates } = setUp({
      ...ITEM,
      productId: "product-a",
    });

    updateWorkItem("item-a", { repository: "acme/api" });

    expect(updates.map((update) => update.values.repository)).toEqual([
      "acme/api",
    ]);
  });

  test("rejects a repository that the product does not have", () => {
    const { updateWorkItem } = setUp({ ...ITEM, productId: "product-a" });

    expect(updateWorkItem("item-a", { repository: "acme/other" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "invalid_value" }],
    });
  });

  test.each<[string, RunResult, boolean]>([
    ["canceled while running or paused", "canceled", false],
    ["canceled from failed", "failed", true],
  ])(
    "decides whether a canceled item may change its repository (%s)",
    (_case, latestRunResult, accepted) => {
      const { updateWorkItem } = setUp(
        {
          ...ITEM,
          productId: "product-a",
          effectiveProductId: "product-a",
          repository: "acme/web",
          status: "canceled",
        },
        latestRunResult,
      );

      expect(updateWorkItem("item-a", { repository: "acme/api" }).ok).toBe(
        accepted,
      );
    },
  );

  test("refuses to change the repository of an item canceled while it waited for input", () => {
    const { updateWorkItem } = setUp(
      {
        ...ITEM,
        productId: "product-a",
        effectiveProductId: "product-a",
        repository: "acme/web",
        status: "canceled",
      },
      "failed",
      [],
      true,
    );

    expect(updateWorkItem("item-a", { repository: "acme/api" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "locked" }],
    });
  });

  test.each(["pr_closed", "pr_taken"] as const)(
    "lets a review item canceled for %s change its repository, since it has no run to continue",
    (reason) => {
      const { updateWorkItem } = setUp(
        {
          ...ITEM,
          kind: "review",
          productId: "product-a",
          effectiveProductId: "product-a",
          repository: "acme/web",
          status: "canceled",
        },
        "canceled",
        [],
        false,
        undefined,
        PRODUCT,
        reason,
      );

      expect(updateWorkItem("item-a", { repository: "acme/api" })).toEqual({
        ok: true,
      });
    },
  );

  test("decides whether a canceled item may change its repository from the run that creates the pull request, not from a newer revision run", () => {
    const revision: Run = {
      ...RUN,
      id: "run-2",
      originRunId: "run-1",
      result: "succeeded",
    };
    const { updateWorkItem } = setUp(
      {
        ...ITEM,
        productId: "product-a",
        effectiveProductId: "product-a",
        repository: "acme/web",
        status: "canceled",
      },
      "canceled",
      [revision],
    );

    expect(updateWorkItem("item-a", { repository: "acme/api" }).ok).toBe(false);
  });

  test("makes an item of a deleted product undecided", () => {
    const { updateWorkItem, updates } = setUp({
      ...ITEM,
      productId: "product-gone",
    });

    updateWorkItem("item-a", { productId: null });

    expect(updates.map((update) => update.values.productId)).toEqual([null]);
  });

  test("writes nothing when the values stay the same", () => {
    const { updateWorkItem, updates } = setUp();

    updateWorkItem("item-a", { title: " Old title " });

    expect(updates).toEqual([]);
  });

  test("returns ok when the values stay the same", () => {
    const { updateWorkItem } = setUp();

    expect(updateWorkItem("item-a", { kind: "feature" })).toEqual({
      ok: true,
    });
  });

  test("reports a missing item", () => {
    const { updateWorkItem } = setUp(null);

    expect(updateWorkItem("item-a", { title: "New" })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("reports the broken rules", () => {
    const { updateWorkItem } = setUp();

    expect(updateWorkItem("item-a", { title: "" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "title", code: "required" }],
    });
  });

  test("reports a missing item before the rules", () => {
    const { updateWorkItem } = setUp(null);

    expect(updateWorkItem("item-a", { title: "" })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("writes nothing when a rule is broken", () => {
    const { updateWorkItem, updates } = setUp();

    updateWorkItem("item-a", { title: "" });

    expect(updates).toEqual([]);
  });

  test("reads the time once on a change", () => {
    const { updateWorkItem, readings } = setUp();

    updateWorkItem("item-a", { title: "New title" });

    expect(readings()).toBe(1);
  });

  test("reads no time when a rule is broken", () => {
    const { updateWorkItem, readings } = setUp();

    updateWorkItem("item-a", { title: "" });

    expect(readings()).toBe(0);
  });

  test("reads no time when nothing changes", () => {
    const { updateWorkItem, readings } = setUp();

    updateWorkItem("item-a", { title: "Old title" });

    expect(readings()).toBe(0);
  });
});

describe("createUpdateWorkItem for a review item", () => {
  const REVIEW: WorkItem = {
    ...ITEM,
    kind: "review",
    source: "github_pull_request",
    productId: PRODUCT.id,
    effectiveProductId: PRODUCT.id,
    repository: "acme/web",
  };
  // 元の PR は、acme/web にある。登録した行は、GitHub の ID を持つ。
  const ORIGIN: PullRequestTarget = {
    id: "PR_1",
    repository: "acme/web",
    repositoryId: "R_web",
    number: 31,
    url: "https://github.com/acme/web/pull/31",
    headShaAtLabel: "a".repeat(40),
    superseded: false,
    rereviewPending: null,
    relabelKept: false,
  };
  const WITH_IDS: Product = {
    ...PRODUCT,
    repositories: [
      { id: "repository-api", fullName: "acme/api", githubId: "R_api" },
      { id: "repository-web", fullName: "acme/web", githubId: "R_web" },
    ],
  };
  const REJECTED = {
    ok: false,
    reason: "invalid",
    errors: [{ field: "repository", code: "invalid_value" }],
  } as const;

  test("accepts the repository of the pull request", () => {
    const { updateWorkItem } = setUp(
      { ...REVIEW, repository: "acme/api" },
      null,
      [],
      false,
      ORIGIN,
      WITH_IDS,
    );

    expect(updateWorkItem("item-a", { repository: "acme/web" })).toEqual({
      ok: true,
    });
  });

  test("rejects another repository of the product", () => {
    const { updateWorkItem } = setUp(REVIEW, null, [], false, ORIGIN, WITH_IDS);

    expect(updateWorkItem("item-a", { repository: "acme/api" })).toEqual(
      REJECTED,
    );
  });

  test("writes nothing for a repository that was rejected", () => {
    const { updateWorkItem, updates } = setUp(
      REVIEW,
      null,
      [],
      false,
      ORIGIN,
      WITH_IDS,
    );

    updateWorkItem("item-a", { repository: "acme/api" });

    expect(updates).toEqual([]);
  });

  test("rejects a product where the repository cannot be told", () => {
    const { updateWorkItem } = setUp(
      {
        ...REVIEW,
        productId: null,
        effectiveProductId: null,
        repository: null,
      },
      null,
      [],
      false,
      ORIGIN,
      WITH_IDS,
    );

    expect(updateWorkItem("item-a", { productId: PRODUCT.id })).toEqual(
      REJECTED,
    );
  });

  test("tells the repositories apart by the id of GitHub, not by the name", () => {
    const renamed: Product = {
      ...WITH_IDS,
      repositories: [
        { id: "repository-web", fullName: "acme/web", githubId: "R_other" },
        { id: "repository-api", fullName: "acme/api", githubId: "R_api" },
      ],
    };
    const { updateWorkItem } = setUp(
      { ...REVIEW, repository: "acme/api" },
      null,
      [],
      false,
      ORIGIN,
      renamed,
    );

    expect(updateWorkItem("item-a", { repository: "acme/web" })).toEqual(
      REJECTED,
    );
  });

  test("accepts leaving the product undecided", () => {
    const { updateWorkItem } = setUp(REVIEW, null, [], false, ORIGIN, WITH_IDS);

    expect(updateWorkItem("item-a", { productId: null })).toEqual({ ok: true });
  });

  test("does not look at the pull request when only the title is sent", () => {
    const { updateWorkItem } = setUp(REVIEW, null, [], false, undefined);

    expect(updateWorkItem("item-a", { title: "Same" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "title", code: "locked" }],
    });
  });

  test("does not check an item that has no pull request behind it", () => {
    const { updateWorkItem } = setUp(
      REVIEW,
      null,
      [],
      false,
      undefined,
      WITH_IDS,
    );

    expect(updateWorkItem("item-a", { repository: "acme/api" })).toEqual({
      ok: true,
    });
  });

  test("does not check an item that is not a review", () => {
    const { updateWorkItem } = setUp(
      { ...ITEM, productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      null,
      [],
      false,
      ORIGIN,
      WITH_IDS,
    );

    expect(updateWorkItem("item-a", { repository: "acme/api" })).toEqual({
      ok: true,
    });
  });

  test("rejects a product that was removed", () => {
    const { updateWorkItem } = setUp(REVIEW, null, [], false, ORIGIN, {
      ...WITH_IDS,
      id: "product-gone",
    });

    expect(updateWorkItem("item-a", { repository: "acme/web" })).toMatchObject({
      ok: false,
    });
  });
});

describe("createUpdateWorkItem for the cause of a bug", () => {
  const BUG: WorkItem = { ...ITEM, kind: "bug" };
  const CAUSE: WorkItem = {
    ...ITEM,
    id: "item-cause",
    number: 2,
    status: "done",
  };

  test("writes the sent cause", () => {
    const { updateWorkItem, updates } = setUp(
      BUG,
      null,
      [],
      false,
      undefined,
      PRODUCT,
      null,
      [CAUSE],
    );

    updateWorkItem("item-a", { causedBy: "item-cause" });

    expect(updates.map((update) => update.values.causedBy)).toEqual([
      "item-cause",
    ]);
  });

  test("moves the update time when the cause changes", () => {
    const { updateWorkItem, updates } = setUp(
      BUG,
      null,
      [],
      false,
      undefined,
      PRODUCT,
      null,
      [CAUSE],
    );

    updateWorkItem("item-a", { causedBy: "item-cause" });

    expect(updates.map((update) => update.values.updatedAt)).toEqual([NOW]);
  });

  test("writes null when the cause is removed", () => {
    const { updateWorkItem, updates } = setUp({
      ...BUG,
      causedBy: "item-cause",
    });

    updateWorkItem("item-a", { causedBy: null });

    expect(updates.map((update) => update.values.causedBy)).toEqual([null]);
  });

  test("rejects a cause that is not found", () => {
    const { updateWorkItem } = setUp(BUG);

    expect(updateWorkItem("item-a", { causedBy: "item-gone" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "causedBy", code: "invalid_value" }],
    });
  });

  test("rejects a cause on an item that is not a bug", () => {
    const { updateWorkItem } = setUp(
      ITEM,
      null,
      [],
      false,
      undefined,
      PRODUCT,
      null,
      [CAUSE],
    );

    expect(updateWorkItem("item-a", { causedBy: "item-cause" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "causedBy", code: "invalid_value" }],
    });
  });

  test("writes null for a deleted cause when the kind leaves a bug", () => {
    const { updateWorkItem, updates } = setUp({
      ...BUG,
      causedBy: "item-gone",
    });

    updateWorkItem("item-a", { kind: "feature" });

    expect(updates.map((update) => update.values.causedBy)).toEqual([null]);
  });

  test("locks the change of the kind away from a bug with a visible cause", () => {
    const { updateWorkItem } = setUp(
      { ...BUG, causedBy: "item-cause" },
      null,
      [],
      false,
      undefined,
      PRODUCT,
      null,
      [CAUSE],
    );

    expect(updateWorkItem("item-a", { kind: "feature" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "causedBy", code: "locked" }],
    });
  });

  test("lets the MCP entry set the cause of an item that waits for input", () => {
    const { updateWorkItem } = setUp(
      { ...BUG, status: "awaiting_input" },
      null,
      [],
      false,
      undefined,
      PRODUCT,
      null,
      [CAUSE],
    );

    expect(updateWorkItem("item-a", { causedBy: "item-cause" }, "mcp")).toEqual(
      { ok: true },
    );
  });
});

describe("createUpdateWorkItem and the mark of the pattern judgement", () => {
  // 判断を試みた Issue のタスク。印は、今の更新日時に合っている。
  const MARKED: WorkItem = {
    ...ITEM,
    source: "github_issue",
    patternJudgedAt: CREATED_AT,
  };
  const UNMARKED: WorkItem = { ...ITEM, source: "github_issue" };
  const CHOSEN: WorkItem = {
    ...ITEM,
    source: "github_issue",
    pattern: "requirements_first",
    patternChosenBy: "factory",
    patternReason: "Open decisions.",
    patternHardToUndo: null,
    patternJudgedAt: CREATED_AT,
    startAfter: null,
  };

  function written(
    stored: WorkItem,
    input: Parameters<ReturnType<typeof setUp>["updateWorkItem"]>[1],
    entry?: "human" | "mcp",
  ) {
    const { updateWorkItem, updates } = setUp(stored);
    updateWorkItem("item-a", input, entry);
    return updates[0]?.values;
  }

  test("carries the mark to the new update time when only the kind changed", () => {
    expect(written(MARKED, { kind: "bug" })?.patternJudgedAt).toEqual(NOW);
  });

  test("keeps the old mark when the title changed", () => {
    expect(written(MARKED, { title: "Other" })?.patternJudgedAt).toEqual(
      CREATED_AT,
    );
  });

  test("keeps the old mark when the description changed", () => {
    expect(written(MARKED, { description: "Other" })?.patternJudgedAt).toEqual(
      CREATED_AT,
    );
  });

  test("writes no mark for a change of the kind of an item that was not judged", () => {
    expect(written(UNMARKED, { kind: "bug" })?.patternJudgedAt).toBeNull();
  });

  test("marks the text that the MCP entry wrote, so that it is not judged", () => {
    expect(
      written(UNMARKED, { title: "Other" }, "mcp")?.patternJudgedAt,
    ).toEqual(NOW);
  });

  test("marks the text that the MCP entry wrote over a mark of the older text", () => {
    expect(
      written(MARKED, { description: "Other" }, "mcp")?.patternJudgedAt,
    ).toEqual(NOW);
  });

  test("moves the mark when the MCP entry rewrites an item that is not from an Issue", () => {
    expect(
      written({ ...MARKED, source: "ui" }, { title: "Other" }, "mcp")
        ?.patternJudgedAt,
    ).toEqual(NOW);
  });

  test("keeps the old mark when the MCP entry rewrites a child split from a design", () => {
    expect(
      written(
        { ...MARKED, source: "ui", splitChild: true },
        { title: "Other" },
        "mcp",
      )?.patternJudgedAt,
    ).toEqual(CREATED_AT);
  });

  test("does not mark the text that a human wrote", () => {
    expect(
      written(UNMARKED, { title: "Other" }, "human")?.patternJudgedAt,
    ).toBeNull();
  });

  test("keeps the choice of the factory when the MCP entry rewrites the text", () => {
    expect(written(CHOSEN, { title: "Other" }, "mcp")).toMatchObject({
      pattern: "requirements_first",
      patternChosenBy: "factory",
    });
  });

  test("clears the choice of the factory when a human rewrites the text", () => {
    expect(written(CHOSEN, { title: "Other" }, "human")).toMatchObject({
      pattern: null,
      patternChosenBy: null,
    });
  });
});

describe("createUpdateWorkItem and the time that the text changed", () => {
  function written(
    input: Parameters<ReturnType<typeof setUp>["updateWorkItem"]>[1],
    entry?: "human" | "mcp",
  ) {
    const { updateWorkItem, updates } = setUp();
    updateWorkItem("item-a", input, entry);
    return updates[0]?.values;
  }

  test.each([
    ["title", { title: "Other" }],
    ["description", { description: "Other" }],
  ] as const)("writes the time when the %s changed", (_field, input) => {
    expect(written(input)?.textUpdatedAt).toEqual(NOW);
  });

  test("writes the time when the MCP entry changed the text", () => {
    expect(written({ title: "Other" }, "mcp")?.textUpdatedAt).toEqual(NOW);
  });

  test("leaves the time as it was when only the kind changed", () => {
    expect(written({ kind: "bug" })?.textUpdatedAt).toBeUndefined();
  });

  test("leaves the time as it was when the same text is sent with another change", () => {
    expect(
      written({ title: ITEM.title, kind: "bug" })?.textUpdatedAt,
    ).toBeUndefined();
  });
});

describe("createUpdateWorkItem and the notice of the pattern judgement", () => {
  const ISSUE: WorkItem = { ...ITEM, source: "github_issue" };
  const MARKED: WorkItem = { ...ISSUE, patternJudgedAt: CREATED_AT };

  function notifiedBy(
    stored: WorkItem,
    input: Parameters<ReturnType<typeof setUp>["updateWorkItem"]>[1],
    entry?: "human" | "mcp",
  ) {
    const { updateWorkItem, notified } = setUp(stored);
    updateWorkItem("item-a", input, entry);
    return notified;
  }

  test("tells when a human changed the text of an Issue item", () => {
    expect(notifiedBy(ISSUE, { title: "Other" })).toEqual(["waiting"]);
  });

  test("tells when a human changed the text of an item that was judged", () => {
    expect(notifiedBy(MARKED, { description: "Other" })).toEqual(["waiting"]);
  });

  test("does not tell when the MCP entry changed the text", () => {
    expect(notifiedBy(ISSUE, { title: "Other" }, "mcp")).toEqual([]);
  });

  test("does not tell when only the kind of a judged item changed", () => {
    expect(notifiedBy(MARKED, { kind: "bug" })).toEqual([]);
  });

  test("tells when a human changed the text of an item from the screen", () => {
    expect(notifiedBy(ITEM, { title: "Other" })).toEqual(["waiting"]);
  });

  test("does not tell for an item from an entry that is not judged", () => {
    expect(
      notifiedBy({ ...ITEM, source: "improvement" }, { title: "Other" }),
    ).toEqual([]);
  });

  test("does not tell for a child that was split from a design", () => {
    expect(
      notifiedBy({ ...ITEM, splitChild: true }, { title: "Other" }),
    ).toEqual([]);
  });

  test("does not tell when the MCP entry changed the text of an item from the MCP entry", () => {
    expect(
      notifiedBy({ ...ITEM, source: "mcp" }, { title: "Other" }, "mcp"),
    ).toEqual([]);
  });

  test("does not tell when nothing changed", () => {
    expect(notifiedBy(ISSUE, { title: ITEM.title })).toEqual([]);
  });
});

describe("createUpdateWorkItem and returning the pattern to the factory", () => {
  // 人が選んだタスクと、判断を試みたタスク。どちらも、印は今の更新日時に合っている。
  const HUMAN_CHOSE: WorkItem = {
    ...ITEM,
    source: "github_issue",
    pattern: "design_first",
    patternChosenBy: "human",
    patternJudgedAt: CREATED_AT,
  };
  const FACTORY_CHOSE: WorkItem = {
    ...ITEM,
    source: "github_issue",
    pattern: "requirements_first",
    patternChosenBy: "factory",
    patternReason: "Open decisions.",
    patternHardToUndo: null,
    patternJudgedAt: CREATED_AT,
    startAfter: null,
  };

  function run(stored: WorkItem, input: { title?: string } = {}) {
    const { updateWorkItem, updates, notified } = setUp(stored);
    updateWorkItem("item-a", { ...input, returnPatternToFactory: true });
    return { values: updates[0]?.values, notified };
  }

  test("writes no mark, even when the mark matched the update time", () => {
    expect(run(FACTORY_CHOSE).values?.patternJudgedAt).toBeNull();
  });

  test("writes no mark when a human choice goes back", () => {
    expect(run(HUMAN_CHOSE).values?.patternJudgedAt).toBeNull();
  });

  test("writes no mark when the title changes in the same update", () => {
    expect(
      run(HUMAN_CHOSE, { title: "Other" }).values?.patternJudgedAt,
    ).toBeNull();
  });

  test("tells that the item waits for the judgement", () => {
    expect(run(HUMAN_CHOSE).notified).toEqual(["waiting"]);
  });

  test("does not tell for an item that is on hold", () => {
    expect(run({ ...HUMAN_CHOSE, status: "on_hold" }).notified).toEqual([]);
  });

  test("leaves the time that the text changed as it was", () => {
    expect(run(HUMAN_CHOSE).values?.textUpdatedAt).toBeUndefined();
  });

  test("moves the time that the text changed when the title changes too", () => {
    expect(run(HUMAN_CHOSE, { title: "Other" }).values?.textUpdatedAt).toEqual(
      NOW,
    );
  });
});

describe("createUpdateWorkItem for MCP while work requests are delegated", () => {
  const CHOSEN: WorkItem = {
    ...ITEM,
    source: "github_issue",
    pattern: "design_first",
    patternChosenBy: "human",
  };
  const delegatedSetUp = (stored: WorkItem) =>
    setUp(stored, null, [], false, undefined, PRODUCT, null, [], true);

  test("takes a pattern, and records it as the choice of a person", () => {
    const { updateWorkItem, updates } = delegatedSetUp(ITEM);

    updateWorkItem("item-a", { pattern: "design_first" }, "mcp");

    expect(updates[0]?.values).toMatchObject({
      pattern: "design_first",
      patternChosenBy: "human",
    });
  });

  test("hands the choice back to the factory", () => {
    const { updateWorkItem, updates } = delegatedSetUp(CHOSEN);

    updateWorkItem("item-a", { returnPatternToFactory: true }, "mcp");

    expect(updates[0]?.values).toMatchObject({
      pattern: null,
      patternChosenBy: null,
      patternJudgedAt: null,
    });
  });

  test("asks the factory to judge again once the choice is handed back", () => {
    const { updateWorkItem, notified } = delegatedSetUp(CHOSEN);

    updateWorkItem("item-a", { returnPatternToFactory: true }, "mcp");

    expect(notified).toEqual(["waiting"]);
  });

  test.each(["improvement", "audit"] as const)(
    "keeps the pattern of an item of the factory (%s) from MCP",
    (source) => {
      const { updateWorkItem } = delegatedSetUp({ ...CHOSEN, source });

      expect(
        updateWorkItem("item-a", { returnPatternToFactory: true }, "mcp"),
      ).toEqual({
        ok: false,
        reason: "invalid",
        errors: [{ field: "returnPatternToFactory", code: "locked" }],
      });
    },
  );
});

describe("createUpdateWorkItem for MCP while the user approves requirements and designs", () => {
  const chosen = (
    pattern: FlowPattern,
    patternChosenBy: "human" | "factory" = "human",
  ): WorkItem => ({
    ...ITEM,
    source: "github_issue",
    pattern,
    patternChosenBy,
  });
  const keptSetUp = (stored: WorkItem) =>
    setUp(stored, null, [], false, undefined, PRODUCT, null, [], true, false);
  const locked = (field: string) =>
    ({
      ok: false,
      reason: "invalid",
      errors: [{ field, code: "locked" }],
    }) as const;

  test.each<[FlowPattern, FlowPattern | null]>([
    ["design_first", "implementation"],
    ["design_first", null],
    ["design_first", "requirements_first"],
    ["requirements_design_first", "design_first"],
    ["requirements_first", "implementation"],
  ])("keeps the wait for an approval of %s against %s", (from, to) => {
    const { updateWorkItem, updates } = keptSetUp(chosen(from));

    expect([updateWorkItem("item-a", { pattern: to }, "mcp"), updates]).toEqual(
      [locked("pattern"), []],
    );
  });

  test.each<[FlowPattern, FlowPattern]>([
    ["implementation", "design_first"],
    ["design_first", "requirements_design_first"],
    ["design_first", "design_first"],
  ])("takes a change of %s to %s", (from, to) => {
    const { updateWorkItem } = keptSetUp(chosen(from));

    expect(updateWorkItem("item-a", { pattern: to }, "mcp")).toEqual({
      ok: true,
    });
  });

  test.each(["human", "factory"] as const)(
    "does not drop a pattern with a wait for an approval chosen by %s",
    (chooser) => {
      const { updateWorkItem, updates } = keptSetUp(
        chosen("design_first", chooser),
      );

      expect([
        updateWorkItem("item-a", { returnPatternToFactory: true }, "mcp"),
        updates,
      ]).toEqual([locked("returnPatternToFactory"), []]);
    },
  );

  test("hands back a pattern that waits for no approval", () => {
    const { updateWorkItem, updates } = keptSetUp(chosen("implementation"));

    updateWorkItem("item-a", { returnPatternToFactory: true }, "mcp");

    expect(updates[0]?.values).toMatchObject({ patternChosenBy: null });
  });

  test("leaves the screen free to drop the wait", () => {
    const { updateWorkItem } = keptSetUp(chosen("design_first"));

    expect(updateWorkItem("item-a", { pattern: "implementation" })).toEqual({
      ok: true,
    });
  });
});

describe("createUpdateWorkItem for MCP and a pattern that no person chose", () => {
  const FACTORY_CHOSE: WorkItem = {
    ...ITEM,
    source: "github_issue",
    pattern: "implementation",
    patternChosenBy: "factory",
    patternJudgedAt: CREATED_AT,
  };
  const delegatedSetUp = (stored: WorkItem) =>
    setUp(stored, null, [], false, undefined, PRODUCT, null, [], true);
  const handBack = { returnPatternToFactory: true } as const;

  test.each<[string, WorkItem]>([
    ["the factory chose it", FACTORY_CHOSE],
    [
      "nobody chose one",
      { ...FACTORY_CHOSE, pattern: null, patternChosenBy: null },
    ],
  ])("changes nothing when %s", (_case, stored) => {
    const { updateWorkItem, updates, notified } = delegatedSetUp(stored);

    expect([
      updateWorkItem("item-a", handBack, "mcp"),
      updates,
      notified,
    ]).toEqual([{ ok: true }, [], []]);
  });

  test("changes the title alone when it comes with it", () => {
    const { updateWorkItem, updates, notified } = delegatedSetUp(FACTORY_CHOSE);

    updateWorkItem("item-a", { ...handBack, title: "Other" }, "mcp");

    expect([updates[0]?.values, notified]).toMatchObject([
      {
        title: "Other",
        pattern: "implementation",
        patternChosenBy: "factory",
      },
      [],
    ]);
  });

  test("still refuses an item that has started", () => {
    const { updateWorkItem } = delegatedSetUp({
      ...FACTORY_CHOSE,
      status: "running",
    });

    expect(updateWorkItem("item-a", handBack, "mcp")).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "returnPatternToFactory", code: "locked" }],
    });
  });
});
