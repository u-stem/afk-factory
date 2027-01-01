import { describe, expect, test } from "bun:test";

import { parseStatuses } from "@/cli/commands/list";
import { CliError } from "@/cli/errors";
import {
  cli,
  factory,
  json,
  jsonWithoutStartAfter,
  product,
  runSummary,
  summary,
} from "@/cli/fakes.test-support";
import type { WorkItemStatus } from "@/shared/api-types";

const STORE = product({ id: "p-store", name: "ストア" });

const UNFINISHED = {
  items: [
    summary({
      number: 1,
      title: "壊れた",
      status: "failed",
      productId: "p-store",
    }),
    summary({ number: 2, title: "待つ", status: "todo" }),
  ],
  doneCount: 3,
  doneCountByProduct: { "p-store": 1 },
};

const ROUTES = {
  "GET /api/products": json({ items: [STORE] }),
  "GET /api/work-items": json(UNFINISHED),
};

describe("afktory list", () => {
  test("lists the unfinished items in sections", async () => {
    const result = await cli(["list"], ROUTES);

    expect([result.code, result.stdout]).toEqual([
      0,
      [
        "要対応 1",
        "  AFK-1  壊れた  ストア  失敗",
        "",
        "着手待ち 1  上から順に着手します",
        "  AFK-2  待つ",
        "",
      ].join("\n"),
    ]);
  });

  test("lists the items of an old server that does not know the start time", async () => {
    const result = await cli(["list"], {
      ...ROUTES,
      "GET /api/work-items": jsonWithoutStartAfter(UNFINISHED),
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      expect.stringContaining("AFK-2  待つ"),
    ]);
  });

  test("lists the items of an old server that does not tell which work they belong to", async () => {
    const unknown = ["turn", "parent", "origin", "childrenProgress"];
    const old: unknown = JSON.parse(
      JSON.stringify(UNFINISHED, (key, value: unknown) =>
        unknown.includes(key) ? undefined : value,
      ),
    );

    const result = await cli(["list"], {
      ...ROUTES,
      "GET /api/work-items": json(old),
    });

    expect([result.code, result.stdout.split("\n").slice(0, 2)]).toEqual([
      0,
      ["要対応 1", "  AFK-1  壊れた  ストア  失敗"],
    ]);
  });

  test("marks the headings on a terminal", async () => {
    const result = await cli(["list"], ROUTES, {
      outIsTty: true,
      columns: 40,
      env: { NO_COLOR: "1" },
    });

    expect(result.stdout.split("\n").map((line) => line.slice(0, 1))).toEqual([
      "!",
      " ",
      "",
      "-",
      " ",
      "",
    ]);
  });

  test("lists a pull request that waits and a result that waits under one heading", async () => {
    const result = await cli(["list"], {
      ...ROUTES,
      "GET /api/work-items": json({
        ...UNFINISHED,
        items: [
          summary({ number: 4, title: "調べた", status: "reported" }),
          summary({ number: 3, title: "直した", status: "in_review" }),
        ],
      }),
    });

    expect(result.stdout).toBe(
      [
        "要対応 2",
        "  AFK-4  調べた  確認待ち",
        "         調査の結果が出ました",
        "  AFK-3  直した  確認待ち",
        "",
      ].join("\n"),
    );
  });

  test("keeps both kinds of waiting when it is asked for by the name on the screen", async () => {
    const result = await cli(["list", "--status", "確認待ち"], {
      ...ROUTES,
      "GET /api/work-items": json({
        ...UNFINISHED,
        items: [
          summary({ number: 4, title: "調べた", status: "reported" }),
          summary({ number: 3, title: "直した", status: "in_review" }),
          summary({ number: 2, title: "待つ", status: "todo" }),
        ],
      }),
    });

    expect(result.stdout).toContain("要対応 2");
  });

  test.each([["awaiting_input"], ["入力待ち"]])(
    "keeps the items that wait for input when it is asked for by the name %s",
    async (name) => {
      const result = await cli(["list", "--status", name], {
        ...ROUTES,
        "GET /api/work-items": json({
          ...UNFINISHED,
          items: [
            summary({ number: 5, title: "問う", status: "awaiting_input" }),
            summary({ number: 2, title: "待つ", status: "todo" }),
          ],
        }),
      });

      expect(result.stdout).toContain("要対応 1");
    },
  );

  test("keeps only the results that wait when it is asked for by the API name", async () => {
    const result = await cli(["list", "--status", "reported"], {
      ...ROUTES,
      "GET /api/work-items": json({
        ...UNFINISHED,
        items: [
          summary({ number: 4, title: "調べた", status: "reported" }),
          summary({ number: 3, title: "直した", status: "in_review" }),
        ],
      }),
    });

    expect(result.stdout).toContain("要対応 1");
  });

  test("says nothing starts when auto-run is off, as the screen does", async () => {
    const result = await cli(["list"], {
      ...ROUTES,
      "GET /api/factory": json(factory()),
    });

    expect(result.stdout).toContain(
      "着手待ち 1  自動進行が無効のため着手されません",
    );
  });

  test("keeps the usual waiting note when auto-run is on", async () => {
    const on = factory();
    const result = await cli(["list"], {
      ...ROUTES,
      "GET /api/factory": json({
        ...on,
        settings: { ...on.settings, autoRun: true },
      }),
    });

    expect(result.stdout).toContain("着手待ち 1  上から順に着手します");
  });

  test("keeps the usual waiting note when the factory state cannot be read", async () => {
    const result = await cli(["list"], ROUTES);

    expect(result.stdout).toContain("着手待ち 1  上から順に着手します");
  });

  test("points to the finished items on the standard error", async () => {
    const result = await cli(["list"], ROUTES);

    expect(result.stderr).toBe("終わったタスク3件（afktory list --done）\n");
  });

  test("prints the response as it is with --json", async () => {
    const result = await cli(["list", "--json"], ROUTES);

    expect(JSON.parse(result.stdout)).toEqual(UNFINISHED);
  });

  test("narrows the items by the status", async () => {
    const result = await cli(["list", "--status", "失敗", "--json"], ROUTES);

    expect(JSON.parse(result.stdout).items).toEqual([UNFINISHED.items[0]]);
  });

  test("narrows the items by the product", async () => {
    const result = await cli(["list", "--product", "ストア", "--json"], ROUTES);

    expect(JSON.parse(result.stdout).items).toEqual([UNFINISHED.items[0]]);
  });

  test("shows only the work of the product it was narrowed to", async () => {
    const result = await cli(["list", "--product", "ストア"], ROUTES);

    expect([result.stdout, result.stderr]).toEqual([
      "要対応 1\n  AFK-1  壊れた  ストア  失敗\n",
      "終わったタスク1件（afktory list --done）\n",
    ]);
  });

  test("counts the sub-item that moved to another product for its parent when narrowed by the product", async () => {
    const parent = summary({
      number: 5,
      title: "分けた親",
      status: "awaiting_children",
      productId: "p-store",
      childrenProgress: { done: 0, total: 1, stalled: false, trashed: false },
    });
    const { id, number, title, status } = parent;
    const moved = summary({
      number: 6,
      title: "移した分",
      parent: { id, number, title, status },
    });

    const result = await cli(["list", "--product", "ストア"], {
      ...ROUTES,
      "GET /api/work-items": json({ ...UNFINISHED, items: [parent, moved] }),
    });

    expect(result.stdout).toBe(
      "進行中 1\n  AFK-5  分けた親  ストア  0 / 1 完了\n",
    );
  });

  test("counts the finished items of the product only when narrowed by the product", async () => {
    const result = await cli(["list", "--product", "ストア", "--json"], ROUTES);

    expect(JSON.parse(result.stdout)).toMatchObject({
      doneCount: 1,
      doneCountByProduct: { "p-store": 1 },
    });
  });

  test("counts no finished item for a product that has none", async () => {
    const result = await cli(["list", "--product", "ストア", "--json"], {
      ...ROUTES,
      "GET /api/work-items": json({ ...UNFINISHED, doneCountByProduct: {} }),
    });

    expect(JSON.parse(result.stdout)).toMatchObject({
      doneCount: 0,
      doneCountByProduct: {},
    });
  });

  test("leaves the counts of the finished items alone when narrowed by the status", async () => {
    const result = await cli(["list", "--status", "失敗", "--json"], ROUTES);

    expect(JSON.parse(result.stdout)).toMatchObject({
      doneCount: 3,
      doneCountByProduct: { "p-store": 1 },
    });
  });

  test("lists the finished items with the limit", async () => {
    const page = {
      items: [
        summary({
          number: 9,
          title: "終わった",
          status: "done",
          finishedAt: "2026-12-05T01:00:00.000Z",
        }),
      ],
      hasMore: false,
    };

    const result = await cli(["list", "--done", "--limit", "10"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=10": json(page),
    });

    expect(result.stdout).toBe("AFK-9  完了  終わった  12月5日\n");
  });

  test("narrows the finished items by the product on the server", async () => {
    const result = await cli(["list", "--done", "--product", "ストア"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=50&productId=p-store": json({
        items: [],
        hasMore: false,
      }),
    });

    expect(result.stdout).toBe(
      "このプロダクトの終了したタスクはまだありません。\n",
    );
  });

  test("narrows the finished items by the status", async () => {
    const page = {
      items: [
        summary({ number: 9, title: "a", status: "done" }),
        summary({ number: 8, title: "b", status: "canceled" }),
      ],
      hasMore: false,
    };

    const result = await cli(
      ["list", "--done", "--status", "canceled", "--json"],
      { ...ROUTES, "GET /api/work-items/done?limit=1000": json(page) },
    );

    expect(JSON.parse(result.stdout).items).toEqual([page.items[1]]);
  });

  test("reads 着手待ち as the same status as todo", async () => {
    const byLabel = await cli(
      ["list", "--status", "着手待ち", "--json"],
      ROUTES,
    );
    const byName = await cli(["list", "--status", "todo", "--json"], ROUTES);

    expect(JSON.parse(byLabel.stdout).items).toEqual([UNFINISHED.items[1]]);
    expect(byLabel.stdout).toBe(byName.stdout);
  });

  test("says that no item has the status although others exist", async () => {
    const result = await cli(["list", "--status", "一時停止"], ROUTES);

    expect([result.code, result.stdout]).toEqual([
      0,
      "一時停止のタスクはありません。\n",
    ]);
  });

  test("says that no item of the product has the status", async () => {
    const result = await cli(
      ["list", "--status", "着手待ち", "--product", "ストア"],
      ROUTES,
    );

    expect(result.stdout).toBe(
      "このプロダクトの着手待ちのタスクはありません。\n",
    );
  });

  test("reads the finished items for a status that only they have", async () => {
    const page = {
      items: [
        summary({
          number: 9,
          title: "終わった",
          status: "done",
          finishedAt: "2026-12-05T01:00:00.000Z",
        }),
      ],
      hasMore: false,
    };

    const result = await cli(["list", "--status", "完了"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=1000": json(page),
    });

    expect(result.stdout).toBe("AFK-9  完了  終わった  12月5日\n");
  });

  test("says that no finished item has the status", async () => {
    const result = await cli(["list", "--status", "中止"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=1000": json({
        items: [],
        hasMore: false,
      }),
    });

    expect(result.stdout).toBe("中止のタスクはありません。\n");
  });

  // 完了と中止が混ざった、終わったタスク。新しい順。
  const MIXED = [
    summary({ number: 9, title: "a", status: "canceled" }),
    summary({ number: 8, title: "b", status: "canceled" }),
    summary({ number: 7, title: "c", status: "done" }),
    summary({ number: 6, title: "d", status: "canceled" }),
    summary({ number: 5, title: "e", status: "canceled" }),
  ];

  test("shows as many items of the status as --limit says, not fewer", async () => {
    const result = await cli(
      ["list", "--status", "中止", "--limit", "3", "--json"],
      {
        ...ROUTES,
        "GET /api/work-items/done?limit=1000": json({
          items: MIXED,
          hasMore: false,
        }),
      },
    );

    expect(
      JSON.parse(result.stdout).items.map(
        (item: { number: number }) => item.number,
      ),
    ).toEqual([9, 8, 6]);
  });

  test("says on the standard error that there are more items of the status", async () => {
    const result = await cli(["list", "--status", "中止", "--limit", "3"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=1000": json({
        items: MIXED,
        hasMore: false,
      }),
    });

    expect(result.stderr).toBe(
      "さらに古いタスクがあります。--limit で件数を増やせます。\n",
    );
  });

  test("marks the json as having more when the status has more items than the limit", async () => {
    const result = await cli(
      ["list", "--status", "中止", "--limit", "3", "--json"],
      {
        ...ROUTES,
        "GET /api/work-items/done?limit=1000": json({
          items: MIXED,
          hasMore: false,
        }),
      },
    );

    expect(JSON.parse(result.stdout).hasMore).toBe(true);
  });

  test("says what the ceiling is when older items may match the status", async () => {
    const result = await cli(["list", "--status", "中止", "--limit", "9"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=1000": json({
        items: MIXED,
        hasMore: true,
      }),
    });

    expect(result.stderr).toBe(
      "新しい1000件までを読みました。それより古いタスクは一覧に表示できません。\n",
    );
  });

  test("says what the ceiling is when --limit is already the largest", async () => {
    const result = await cli(["list", "--done", "--limit", "1000"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=1000": json({
        items: MIXED,
        hasMore: true,
      }),
    });

    expect(result.stderr).toBe(
      "新しい1000件までを読みました。それより古いタスクは一覧に表示できません。\n",
    );
  });

  test("says that --limit can show more when --done has older items", async () => {
    const result = await cli(["list", "--done", "--limit", "5"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=5": json({
        items: MIXED,
        hasMore: true,
      }),
    });

    expect(result.stderr).toBe(
      "さらに古いタスクがあります。--limit で件数を増やせます。\n",
    );
  });

  test("says nothing about older items when the status has no more", async () => {
    const result = await cli(["list", "--status", "中止", "--limit", "9"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=1000": json({
        items: MIXED,
        hasMore: false,
      }),
    });

    expect(result.stderr).toBe("");
  });

  test("exits with 2 and guides when --done is given with a status it does not hold", async () => {
    const result = await cli(["list", "--done", "--status", "失敗"], ROUTES);

    expect([result.code, result.stderr.split("\n").slice(0, 1)]).toEqual([
      2,
      [
        "afktory: --done の一覧には完了と中止のタスクだけが表示されます。失敗のタスクは --done を付けずに表示できます。",
      ],
    ]);
  });

  test.each([
    ["--limit without --done", ["list", "--limit", "5"]],
    ["a limit that is not a number", ["list", "--done", "--limit", "many"]],
    ["a limit of zero", ["list", "--done", "--limit", "0"]],
    ["a limit over the maximum", ["list", "--done", "--limit", "1001"]],
    ["a negative limit after a space", ["list", "--done", "-L", "-5"]],
    ["an unknown status", ["list", "--status", "かも"]],
    ["an extra word", ["list", "foo"]],
  ])("exits with 2 for %s", async (_case, argv) => {
    const result = await cli(argv, ROUTES);

    expect(result.code).toBe(2);
  });

  test("names the range for a negative limit", async () => {
    const result = await cli(["list", "--done", "-L", "-5"], ROUTES);

    expect(result.stderr.split("\n")[0]).toBe(
      "afktory: --limit は 1 から 1000 の整数にしてください: -5",
    );
  });

  test("exits with 1 for a product that does not exist", async () => {
    const result = await cli(["list", "--product", "なし"], ROUTES);

    expect(result.code).toBe(1);
  });
});

describe("afktory list --status with a design that waits for the person", () => {
  const WAITING = {
    ...ROUTES,
    "GET /api/work-items": json({
      ...UNFINISHED,
      items: [
        summary({
          number: 3,
          title: "設計を見る",
          status: "paused",
          turn: "approval",
          run: runSummary({ result: "paused", pauseReason: "design_review" }),
        }),
        summary({
          number: 4,
          title: "止めた",
          status: "paused",
          turn: null,
          run: runSummary({ result: "paused", pauseReason: "user" }),
        }),
      ],
    }),
  };

  // 出た行の番号。
  async function listedWith(status: string): Promise<readonly string[]> {
    const { stdout } = await cli(["list", "--status", status], WAITING);
    return stdout.match(/AFK-\d+/g) ?? [];
  }

  test.each([
    ["確認待ち", ["AFK-3"]],
    ["一時停止", ["AFK-4"]],
  ])("finds by the name that the screen shows (%s)", async (name, numbers) => {
    expect(await listedWith(name)).toEqual(numbers);
  });

  test.each([
    ["in_review", []],
    ["paused", ["AFK-3", "AFK-4"]],
  ])(
    "finds by the status itself with the API name (%s)",
    async (name, numbers) => {
      expect(await listedWith(name)).toEqual(numbers);
    },
  );

  test("says which status is empty when the same name has others", async () => {
    const { stdout } = await cli(["list", "--status", "in_review"], WAITING);

    expect(stdout).toBe("確認待ち（in_review）のタスクはありません。\n");
  });

  test("gives the same items as json", async () => {
    const { stdout } = await cli(
      ["list", "--status", "確認待ち", "--json"],
      WAITING,
    );

    expect(
      JSON.parse(stdout).items.map((item: { number: number }) => item.number),
    ).toEqual([3]);
  });
});

describe("parseStatuses", () => {
  test.each<[string, string, WorkItemStatus[]]>([
    ["the API name", "on_hold", ["on_hold"]],
    ["the API name in capitals", "ON_HOLD", ["on_hold"]],
    ["the name on the screen", "保留", ["on_hold"]],
    ["a name with spaces", " failed ", ["failed"]],
    ["the API name of the PRs that wait", "in_review", ["in_review"]],
    ["the API name of the results that wait", "reported", ["reported"]],
    ["the name that two statuses share", "確認待ち", ["in_review", "reported"]],
  ])("reads %s", (_case, text, statuses) => {
    expect(parseStatuses(text).statuses).toEqual(statuses);
  });

  test.each([
    ["保留", true],
    ["on_hold", false],
  ])("tells whether %s is a name on the screen", (text, byLabel) => {
    expect(parseStatuses(text).byLabel).toBe(byLabel);
  });

  test("rejects an unknown status with the list of statuses", () => {
    expect(() => parseStatuses("かも")).toThrow(CliError);
  });
});
