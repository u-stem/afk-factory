import { describe, expect, test } from "bun:test";

import { parseStatus } from "@/cli/commands/list";
import { CliError } from "@/cli/errors";
import { cli, json, product, summary } from "@/cli/fakes.test-support";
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

describe("afkctl list", () => {
  test("lists the unfinished items in sections", async () => {
    const result = await cli(["list"], ROUTES);

    expect([result.code, result.stdout]).toEqual([
      0,
      [
        "失敗 (1)",
        "  #1  機能  壊れた  ストア  12月4日",
        "",
        "待機中 (1)  上から順に着手します",
        "  #2  機能  待つ            12月4日",
        "",
      ].join("\n"),
    ]);
  });

  test("points to the finished items on the standard error", async () => {
    const result = await cli(["list"], ROUTES);

    expect(result.stderr).toBe("終わった項目 3 件（afkctl list --done）\n");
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

    expect(result.stdout).toBe("#9  完了  終わった  12月5日\n");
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
      "このプロダクトの完了した作業項目はまだありません。\n",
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
      { ...ROUTES, "GET /api/work-items/done?limit=50": json(page) },
    );

    expect(JSON.parse(result.stdout).items).toEqual([page.items[1]]);
  });

  test("says that no item has the status although others exist", async () => {
    const result = await cli(["list", "--status", "一時停止"], ROUTES);

    expect([result.code, result.stdout]).toEqual([
      0,
      "一時停止の作業項目はありません。\n",
    ]);
  });

  test("says that no item of the product has the status", async () => {
    const result = await cli(
      ["list", "--status", "待機中", "--product", "ストア"],
      ROUTES,
    );

    expect(result.stdout).toBe(
      "このプロダクトの待機中の作業項目はありません。\n",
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
      "GET /api/work-items/done?limit=50": json(page),
    });

    expect(result.stdout).toBe("#9  完了  終わった  12月5日\n");
  });

  test("says that no finished item has the status", async () => {
    const result = await cli(["list", "--status", "中止"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=50": json({ items: [], hasMore: false }),
    });

    expect(result.stdout).toBe("中止の作業項目はありません。\n");
  });

  test("takes --limit for a status that only the finished items have", async () => {
    const result = await cli(["list", "--status", "完了", "--limit", "7"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=7": json({ items: [], hasMore: false }),
    });

    expect(result.code).toBe(0);
  });

  test("exits with 2 and guides when --done is given with a status it does not hold", async () => {
    const result = await cli(["list", "--done", "--status", "失敗"], ROUTES);

    expect([result.code, result.stderr.split("\n").slice(0, 1)]).toEqual([
      2,
      [
        "afkctl: --done の一覧には、完了と中止の項目だけが出ます。失敗の項目は、--done を付けずに出せます。",
      ],
    ]);
  });

  test.each([
    ["--limit without --done", ["list", "--limit", "5"]],
    ["a limit that is not a number", ["list", "--done", "--limit", "many"]],
    ["a limit of zero", ["list", "--done", "--limit", "0"]],
    ["a limit over the maximum", ["list", "--done", "--limit", "1001"]],
    ["an unknown status", ["list", "--status", "かも"]],
    ["an extra word", ["list", "foo"]],
  ])("exits with 2 for %s", async (_case, argv) => {
    const result = await cli(argv, ROUTES);

    expect(result.code).toBe(2);
  });

  test("exits with 1 for a product that does not exist", async () => {
    const result = await cli(["list", "--product", "なし"], ROUTES);

    expect(result.code).toBe(1);
  });
});

describe("parseStatus", () => {
  test.each<[string, string, WorkItemStatus]>([
    ["the API name", "on_hold", "on_hold"],
    ["the name on the screen", "保留", "on_hold"],
    ["a name with spaces", " failed ", "failed"],
  ])("reads %s", (_case, text, status) => {
    expect(parseStatus(text)).toBe(status);
  });

  test("rejects an unknown status with the list of statuses", () => {
    expect(() => parseStatus("かも")).toThrow(CliError);
  });
});
