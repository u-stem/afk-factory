import { describe, expect, test } from "bun:test";

import { createListWorkItems } from "@/server/application/list-work-items";
import type { ProductListItem } from "@/server/application/ports/product-repository";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { latestOf } from "@/server/application/preparation-rows.test-support";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { StoredRepository } from "@/server/domain/repository-identity";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";
import type { StartBlocker } from "@/server/domain/start-blocker";
import type { WorkItemSummary } from "@/server/domain/work-item";

const STARTED_AT = new Date("2026-12-01T09:00:00.000Z");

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
  closeReason: null,
  humanCommitCount: null,
};

function product(id: string, repositories: readonly string[]): ProductListItem {
  return { id, name: `Name of ${id}`, repositories };
}

type Mark = NonNullable<ReturnType<StartBlocks["get"]>>;

const INVALID_CONFIG: Mark = {
  reason: "invalid_config",
  repository: "acme/web",
  issues: { items: [{ kind: "json" }], omitted: 0 },
};

function setUp(
  items: WorkItemSummary[],
  options: {
    readonly runs?: ReadonlyMap<string, Run>;
    readonly products?: ProductListItem[];
    /** 作業項目の ID ごとの、着手の確かめが付けた印。 */
    readonly marks?: Readonly<Record<string, Mark>>;
    readonly finishedCounts?: ReadonlyMap<string | null, number>;
    /** 登録したリポジトリと、準備の試み。 */
    readonly registered?: readonly StoredRepository[];
    readonly preparations?: readonly Preparation[];
  } = {},
) {
  const runQueries: (readonly string[])[] = [];
  const repository: Pick<
    WorkItemRepository,
    "listUnfinished" | "countFinished"
  > = {
    listUnfinished: () => items,
    countFinished: () => options.finishedCounts ?? new Map(),
  };
  const blocks: Pick<StartBlocks, "get"> = {
    get: (id) => options.marks?.[id],
  };
  const listWorkItems = createListWorkItems({
    repository,
    runs: {
      listLatest: (ids) => {
        runQueries.push(ids);
        return options.runs ?? new Map();
      },
    },
    products: {
      list: () => options.products ?? [],
      listRegisteredRepositories: () => options.registered ?? [],
    },
    blocks,
    preparations: {
      latest: (repository) => latestOf(options.preparations ?? [], repository),
    },
  });
  return Object.assign(listWorkItems, { runQueries });
}

describe("createListWorkItems", () => {
  test("asks to review the draft when the repository's draft awaits approval", () => {
    const awaiting: Preparation = {
      ...newAttempt({
        id: "prep-1",
        repository: { fullName: "acme/web", githubId: null },
        trigger: "human",
        baseSha: "a".repeat(40),
        now: STARTED_AT,
      }),
      state: "awaiting_approval",
    };
    const listWorkItems = setUp(
      [{ ...SUMMARY, effectiveProductId: "product-a" }],
      {
        products: [product("product-a", ["acme/web"])],
        marks: { "id-1": { reason: "missing_config", repository: "acme/web" } },
        registered: [
          {
            id: "repository-web",
            productId: "product-a",
            fullName: "acme/web",
            githubId: null,
          },
        ],
        preparations: [awaiting],
      },
    );

    expect(listWorkItems().items[0]?.startBlocker).toBe(
      "config_awaiting_approval",
    );
  });

  test("returns the summaries with no run and no blocker", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "failed" }]);

    const result = listWorkItems();

    expect(result.items).toEqual([
      { ...SUMMARY, status: "failed", run: null, startBlocker: null },
    ]);
  });

  test("attaches the latest run of each item", () => {
    const listWorkItems = setUp([{ ...SUMMARY, status: "running" }], {
      runs: new Map([["id-1", RUN]]),
    });

    expect(listWorkItems().items.map((item) => item.run)).toEqual([RUN]);
  });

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
});
