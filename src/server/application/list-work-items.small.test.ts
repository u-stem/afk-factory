import { describe, expect, test } from "bun:test";

import { createListWorkItems } from "@/server/application/list-work-items";
import type { ProductListItem } from "@/server/application/ports/product-repository";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { latestOf } from "@/server/application/preparation-rows.test-support";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { ConfigDraft } from "@/server/domain/config-draft";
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
  setupDraft: null,
  setupVersion: 0,
  setupApproval: null,
  setupNotice: null,
  setupVerification: null,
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
    /** 登録したリポジトリと、リポジトリの準備の試み。 */
    readonly registered?: readonly StoredRepository[];
    /** 登録したリポジトリの行を読んだ回数を数える。 */
    readonly registeredReads?: { count: number };
    readonly preparations?: readonly Preparation[];
    /** 設定のファイルの確かめの記憶が「ない」と答えるリポジトリ。 */
    readonly missingConfigs?: readonly string[];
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
      listRegisteredRepositories: () => {
        if (options.registeredReads !== undefined) {
          options.registeredReads.count += 1;
        }
        return options.registered ?? [];
      },
    },
    blocks,
    preparations: {
      latest: (repository) => latestOf(options.preparations ?? [], repository),
    },
    configs: {
      last: (repository) =>
        options.missingConfigs?.includes(repository) === true
          ? { sha: "b".repeat(40), read: { kind: "missing" } }
          : undefined,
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
      draft: DRAFT,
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

  describe("when the config file is missing", () => {
    // 項目は、設定のファイルがないと印が付いた、acme/web を使う待機中の項目。
    function listWith(
      state: Preparation["state"],
      change: Partial<Preparation> = {},
      missingConfigs: readonly string[] = [],
    ) {
      const attempt: Preparation = {
        ...newAttempt({
          id: "prep-1",
          repository: { fullName: "acme/web", githubId: null },
          trigger: "auto",
          baseSha: "a".repeat(40),
          now: STARTED_AT,
        }),
        state,
        ...change,
      };
      return setUp([{ ...SUMMARY, effectiveProductId: "product-a" }], {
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
        preparations: [attempt],
        missingConfigs,
      });
    }

    test.each([
      ["drafting", "drafting", {}, { kind: "drafting", queued: false }],
      [
        "queued",
        "drafting",
        { baseSha: null },
        { kind: "drafting", queued: true },
      ],
      ["verify queued", "verify_queued", {}, { kind: "verify_queued" }],
      ["verifying", "verifying", {}, { kind: "verifying" }],
      [
        "in review",
        "in_review",
        { prNumber: 12, prUrl: "https://github.com/acme/web/pull/12" },
        { kind: "in_review", prNumber: 12 },
      ],
      ["dismissed", "dismissed", {}, { kind: "dismissed" }],
      ["failed", "failed", {}, { kind: "failed" }],
    ] as const)(
      "says what the repository's preparation is doing (%s)",
      (_case, state, change, expected) => {
        const listWorkItems = listWith(state, change);

        expect(listWorkItems().items[0]?.preparation).toEqual(expected);
      },
    );

    test("keeps the missing config as the blocker while a preparation runs", () => {
      const listWorkItems = listWith("drafting");

      expect(listWorkItems().items[0]?.startBlocker).toBe("missing_config");
    });

    test("says the file is still missing after a done preparation", () => {
      const listWorkItems = listWith("done", {}, ["acme/web"]);

      expect(listWorkItems().items[0]?.preparation).toEqual({
        kind: "config_missing",
      });
    });

    test("says nothing about a preparation that was never tried", () => {
      const listWorkItems = setUp(
        [{ ...SUMMARY, effectiveProductId: "product-a" }],
        {
          products: [product("product-a", ["acme/web"])],
          marks: {
            "id-1": { reason: "missing_config", repository: "acme/web" },
          },
        },
      );

      expect(listWorkItems().items[0]?.preparation).toBeNull();
    });

    test("leaves the awaiting draft to the blocker", () => {
      const listWorkItems = listWith("awaiting_approval", { draft: DRAFT });

      expect(listWorkItems().items[0]?.preparation).toBeNull();
    });
  });

  describe("when two products register the same repository name", () => {
    // 行の GitHub の ID が違う(名前を引き継いだ別のリポジトリ)ので、リポジトリの準備の試みも別になる。
    const rows: StoredRepository[] = [
      {
        id: "repository-a",
        productId: "product-a",
        fullName: "acme/web",
        githubId: "R_1",
      },
      {
        id: "repository-b",
        productId: "product-b",
        fullName: "acme/web",
        githubId: "R_9",
      },
    ];
    const attempts: Preparation[] = [
      {
        ...newAttempt({
          id: "prep-a",
          repository: { fullName: "acme/web", githubId: "R_1" },
          trigger: "auto",
          baseSha: "a".repeat(40),
          now: STARTED_AT,
        }),
        state: "verifying",
      },
      {
        ...newAttempt({
          id: "prep-b",
          repository: { fullName: "acme/web", githubId: "R_9" },
          trigger: "auto",
          baseSha: "a".repeat(40),
          now: STARTED_AT,
        }),
        state: "failed",
      },
    ];
    const marks: Record<string, Mark> = {
      "id-a": { reason: "missing_config", repository: "acme/web" },
      "id-b": { reason: "missing_config", repository: "acme/web" },
    };

    test.each([
      ["product-a", "id-a", { kind: "verifying" }],
      ["product-b", "id-b", { kind: "failed" }],
    ] as const)(
      "gives each item the preparation of its own product's row (%s)",
      (_product, id, expected) => {
        const listWorkItems = setUp(
          [
            { ...SUMMARY, id: "id-a", effectiveProductId: "product-a" },
            { ...SUMMARY, id: "id-b", effectiveProductId: "product-b" },
          ],
          {
            products: [
              product("product-a", ["acme/web"]),
              product("product-b", ["acme/web"]),
            ],
            marks,
            registered: rows,
            preparations: attempts,
          },
        );

        expect(
          listWorkItems().items.find((item) => item.id === id)?.preparation,
        ).toEqual(expected);
      },
    );
  });

  test("does not read the registered rows when no item lacks its config file", () => {
    const registeredReads = { count: 0 };
    const listWorkItems = setUp([{ ...SUMMARY, effectiveProductId: "p" }], {
      products: [product("p", ["acme/web"])],
      registeredReads,
    });

    listWorkItems();

    expect(registeredReads.count).toBe(0);
  });

  test("reads the registered rows once for several items that lack their config file", () => {
    const registeredReads = { count: 0 };
    const listWorkItems = setUp(
      [
        { ...SUMMARY, id: "id-1", effectiveProductId: "p" },
        { ...SUMMARY, id: "id-2", effectiveProductId: "p" },
      ],
      {
        products: [product("p", ["acme/web"])],
        marks: {
          "id-1": { reason: "missing_config", repository: "acme/web" },
          "id-2": { reason: "missing_config", repository: "acme/web" },
        },
        registeredReads,
      },
    );

    listWorkItems();

    expect(registeredReads.count).toBe(1);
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
        preparation: null,
      },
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
