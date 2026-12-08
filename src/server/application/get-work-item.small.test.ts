import { describe, expect, test } from "bun:test";

import { createGetWorkItem } from "@/server/application/get-work-item";
import type { RepoConfigIssues } from "@/server/application/ports/repo-config";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { latestOf } from "@/server/application/preparation-rows.test-support";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { ConfigDraft } from "@/server/domain/config-draft";
import type { Product } from "@/server/domain/product";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";
import type { RunResult } from "@/server/domain/run";
import type { StartBlocker } from "@/server/domain/start-blocker";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-01T09:00:00.000Z");

const ITEM: WorkItem = {
  id: "id-1",
  source: "ui",
  number: 1,
  title: "Add a work item",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "todo",
  position: 0,
  effectiveProductId: null,
  createdAt: NOW,
  updatedAt: new Date("2026-12-01T10:30:00.000Z"),
};

// リポジトリが1つだけのプロダクト。選んでいなくても、そのリポジトリを使う。
const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [
    { id: "repository-web", fullName: "acme/web", githubId: null },
  ],
  workItemCount: 1,
};

// リポジトリのないプロダクトと、2つあるプロダクト。着手できない理由を出し分けるため。
const EMPTY_PRODUCT: Product = {
  ...PRODUCT,
  id: "product-empty",
  repositories: [],
};
const TWO_PRODUCT: Product = {
  ...PRODUCT,
  id: "product-two",
  repositories: [
    { id: "repository-web", fullName: "acme/web", githubId: null },
    { id: "repository-api", fullName: "acme/api", githubId: null },
  ],
};

// 同じ名前で、別の GitHub の ID を持つリポジトリを登録したプロダクト。
const RENAMED_PRODUCT: Product = {
  ...PRODUCT,
  id: "product-renamed",
  repositories: [
    { id: "repository-web-2", fullName: "acme/web", githubId: "R_9" },
  ],
};

const RUN: Run = {
  id: "run-1",
  workItemId: "id-1",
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
  closeReason: null,
  humanCommitCount: null,
  setupDraft: null,
  setupVersion: 0,
  setupApproval: null,
  setupNotice: null,
  setupVerification: null,
};

// 承認待ちの試みが持つ案。案のない承認待ちは、設定の画面の行が何も出さないので、項目も承認待ちとは言わない。
const DRAFT: ConfigDraft = {
  setup: [],
  checks: [{ name: "test", run: "bun test", source: null, reason: "tests" }],
  prTemplate: null,
  protectedPaths: [],
  excluded: [],
  removedChecks: [],
  reviewPoints: [],
  claudeMd: null,
};

// acme/web の、承認待ちの案。
const AWAITING: Preparation = {
  ...newAttempt({
    id: "prep-1",
    repository: { fullName: "acme/web", githubId: null },
    trigger: "human",
    baseSha: "a".repeat(40),
    now: NOW,
  }),
  state: "awaiting_approval",
  draft: DRAFT,
};

type Mark = ReturnType<StartBlocks["get"]>;

const MISSING_CONFIG: Mark = {
  reason: "missing_config",
  repository: "acme/web",
};
const INVALID_CONFIG: Mark = {
  reason: "invalid_config",
  repository: "acme/web",
  issues: {
    items: [{ kind: "shape", path: "checks.0.run", problem: "empty" }],
    omitted: 3,
  },
};

// `mark` は、着手の確かめが項目に付けた印。`latestRunResult` は、項目の最新の実行の結果。null なら、実行はない。
function setUp(
  stored: WorkItem,
  mark?: Mark,
  latestRunResult: RunResult | null = null,
  preparations: readonly Preparation[] = [],
  missingConfigs: readonly string[] = [],
) {
  const repository: WorkItemRepository = {
    add: () => {},
    listUnfinished: () => [],
    listFinished: () => [],
    countFinished: () => new Map(),
    findById: (id) => (id === stored.id ? stored : undefined),
    findIdByNumber: () => undefined,
    update: () => {},
    markDeleted: () => false,
    restore: () => false,
    purgeDeletedBefore: () => 0,
    move: () => "moved",
    setStatus: () => false,
    finish: () => false,
    listStartCandidates: () => [],
    countByStatus: () => 0,
    countUnfinishedBySource: () => 0,
  };
  const blocks: Pick<StartBlocks, "get"> = { get: () => mark };
  return createGetWorkItem({
    repository,
    products: {
      findById: (id) =>
        [PRODUCT, EMPTY_PRODUCT, TWO_PRODUCT, RENAMED_PRODUCT].find(
          (product) => product.id === id,
        ),
    },
    runs: {
      listByWorkItem: () =>
        latestRunResult === null ? [] : [{ ...RUN, result: latestRunResult }],
    },
    blocks,
    preparations: {
      latest: (repository) => latestOf(preparations, repository),
    },
    configs: {
      last: (repository) =>
        missingConfigs.includes(repository)
          ? { sha: "b".repeat(40), read: { kind: "missing" } }
          : undefined,
    },
  });
}

describe("createGetWorkItem", () => {
  test("returns the item with the id", () => {
    const getWorkItem = setUp(ITEM);

    const result = getWorkItem("id-1");

    expect(result).toEqual({
      ...ITEM,
      effectiveRepository: null,
      startBlocker: "no_product",
      preparation: null,
      configIssues: null,
      canceledMidRun: false,
    });
  });

  test.each<[string, RunResult | null, boolean]>([
    ["canceled while running or paused", "canceled", true],
    ["canceled from failed", "failed", false],
    ["canceled without a run", null, false],
  ])(
    "tells whether the item was canceled mid run (%s)",
    (_case, latestRunResult, expected) => {
      const getWorkItem = setUp(
        { ...ITEM, status: "canceled" },
        undefined,
        latestRunResult,
      );

      expect(getWorkItem("id-1")?.canceledMidRun).toBe(expected);
    },
  );

  test("returns undefined for an unknown id", () => {
    const getWorkItem = setUp(ITEM);

    expect(getWorkItem("id-x")).toBeUndefined();
  });

  test.each<[string, Partial<WorkItem>, string | null]>([
    [
      "only repository of the product",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      "acme/web",
    ],
    [
      "deleted product",
      { productId: PRODUCT.id, effectiveProductId: null },
      null,
    ],
  ])("fills the repository to use (%s)", (_case, overrides, expected) => {
    const getWorkItem = setUp({ ...ITEM, ...overrides });

    expect(getWorkItem("id-1")?.effectiveRepository).toBe(expected);
  });

  test.each<[string, Partial<WorkItem>, Mark, StartBlocker | null]>([
    ["no product", {}, undefined, "no_product"],
    [
      "deleted product",
      { productId: PRODUCT.id, effectiveProductId: null },
      undefined,
      "no_product",
    ],
    [
      "product without repositories",
      { productId: EMPTY_PRODUCT.id, effectiveProductId: EMPTY_PRODUCT.id },
      undefined,
      "no_repository",
    ],
    [
      "several repositories and none chosen",
      { productId: TWO_PRODUCT.id, effectiveProductId: TWO_PRODUCT.id },
      undefined,
      "repository_not_chosen",
    ],
    [
      "ready to start",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      undefined,
      null,
    ],
    [
      "missing config",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      MISSING_CONFIG,
      "missing_config",
    ],
    [
      "invalid config",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      INVALID_CONFIG,
      "invalid_config",
    ],
    [
      "not waiting",
      {
        status: "running",
        productId: PRODUCT.id,
        effectiveProductId: PRODUCT.id,
      },
      MISSING_CONFIG,
      null,
    ],
  ])("fills the start blocker (%s)", (_case, overrides, mark, expected) => {
    const getWorkItem = setUp({ ...ITEM, ...overrides }, mark);

    expect(getWorkItem("id-1")?.startBlocker).toBe(expected);
  });

  test("asks to review the draft when the repository's draft awaits approval", () => {
    const getWorkItem = setUp(
      { ...ITEM, productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      MISSING_CONFIG,
      null,
      [AWAITING],
    );

    expect(getWorkItem("id-1")?.startBlocker).toBe("config_awaiting_approval");
  });

  test("says what the repository's preparation is doing", () => {
    const drafting: Preparation = { ...AWAITING, state: "drafting" };
    const getWorkItem = setUp(
      { ...ITEM, productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      MISSING_CONFIG,
      null,
      [drafting],
    );

    expect(getWorkItem("id-1")?.preparation).toEqual({
      kind: "drafting",
      queued: false,
    });
  });

  test("says the file is still missing after a done preparation", () => {
    const done: Preparation = { ...AWAITING, state: "done" };
    const getWorkItem = setUp(
      { ...ITEM, productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      MISSING_CONFIG,
      null,
      [done],
      ["acme/web"],
    );

    expect(getWorkItem("id-1")?.preparation).toEqual({
      kind: "config_missing",
    });
  });

  test("says nothing about the preparation when the blocker is not the missing config", () => {
    const drafting: Preparation = { ...AWAITING, state: "drafting" };
    const getWorkItem = setUp(
      { ...ITEM, productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      INVALID_CONFIG,
      null,
      [drafting],
    );

    expect(getWorkItem("id-1")?.preparation).toBeNull();
  });

  test("takes the preparation of the row of the item's own product", () => {
    const other: Preparation = {
      ...newAttempt({
        id: "prep-other",
        repository: { fullName: "acme/web", githubId: "R_1" },
        trigger: "auto",
        baseSha: "a".repeat(40),
        now: NOW,
      }),
      state: "verifying",
    };
    const own: Preparation = {
      ...other,
      id: "prep-own",
      githubId: "R_9",
      state: "failed",
    };
    const getWorkItem = setUp(
      {
        ...ITEM,
        productId: RENAMED_PRODUCT.id,
        effectiveProductId: RENAMED_PRODUCT.id,
      },
      MISSING_CONFIG,
      null,
      [other, own],
    );

    expect(getWorkItem("id-1")?.preparation).toEqual({ kind: "failed" });
  });

  test("keeps the missing config for an item without a live product", () => {
    const getWorkItem = setUp({ ...ITEM }, MISSING_CONFIG, null, [AWAITING]);

    expect(getWorkItem("id-1")?.startBlocker).toBe("no_product");
  });

  test.each<[string, Partial<WorkItem>, Mark, RepoConfigIssues | null]>([
    [
      "invalid config",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      INVALID_CONFIG,
      {
        items: [{ kind: "shape", path: "checks.0.run", problem: "empty" }],
        omitted: 3,
      },
    ],
    [
      "missing config",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      MISSING_CONFIG,
      null,
    ],
    [
      "repository mark",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      { reason: "no_push", repository: "acme/web" },
      null,
    ],
    [
      "no mark",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      undefined,
      null,
    ],
    [
      "invalid config mark on a paused item",
      {
        status: "paused",
        productId: PRODUCT.id,
        effectiveProductId: PRODUCT.id,
      },
      INVALID_CONFIG,
      null,
    ],
  ])("fills the config issues (%s)", (_case, overrides, mark, expected) => {
    const getWorkItem = setUp({ ...ITEM, ...overrides }, mark);

    expect(getWorkItem("id-1")?.configIssues).toEqual(expected);
  });
});
