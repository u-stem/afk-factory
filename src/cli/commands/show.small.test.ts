import { describe, expect, test } from "bun:test";

import { cli, detail, json, run, summary } from "@/cli/fakes.test-support";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "ログインを直す",
  status: "failed",
});
const DETAIL = detail({
  id: ITEM.id,
  number: 16,
  title: "ログインを直す",
  status: "failed",
});
const RUNS = [run({ result: "failed", failureKind: "checks_failed" })];

const ROUTES = {
  "GET /api/work-items": json({
    items: [ITEM],
    doneCount: 0,
    doneCountByProduct: {},
  }),
  [`GET /api/work-items/${ITEM.id}`]: json(DETAIL),
  [`GET /api/work-items/${ITEM.id}/runs`]: json({ items: RUNS }),
  "GET /api/products": json({ items: [] }),
  "GET /api/work-items/done?limit=1000": json({ items: [], hasMore: false }),
};

describe("afkctl show", () => {
  test("shows the item found by its number", async () => {
    const result = await cli(["show", "16"], ROUTES);

    expect(result.stdout.split("\n")[0]).toBe("#16  ログインを直す");
  });

  test("shows the item found by the start of its id", async () => {
    const result = await cli(["show", "0192ce07-0000"], ROUTES);

    expect(result.stdout.split("\n")[0]).toBe("#16  ログインを直す");
  });

  test("tells the URL of the screen of the item", async () => {
    const result = await cli(["show", "16"], ROUTES);

    expect(result.stdout).toMatch(
      new RegExp(`\\n  画面 +http://127.0.0.1:23500/items/${ITEM.id}\\n`),
    );
  });

  test("lists the runs", async () => {
    const result = await cli(["show", "16"], ROUTES);

    expect(result.stdout).toContain("実行 (1)");
  });

  test("prints the item and its runs as they are with --json", async () => {
    const result = await cli(["show", "16", "--json"], ROUTES);

    expect(JSON.parse(result.stdout)).toEqual({ item: DETAIL, runs: RUNS });
  });

  test("exits with 1 when the item is gone before it is read", async () => {
    const result = await cli(["show", "16"], {
      ...ROUTES,
      [`GET /api/work-items/${ITEM.id}`]: json({ error: "Not Found" }, 404),
    });

    expect(result.code).toBe(1);
  });

  test("exits with 1 for a number that does not exist", async () => {
    const result = await cli(["show", "99"], {
      ...ROUTES,
      "GET /api/work-items/done?limit=1000": json({
        items: [],
        hasMore: false,
      }),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      [
        "afkctl: 番号 99 の作業項目は見つかりません。",
        "  一覧は afkctl list（終わった項目は afkctl list --done）で見られます。",
        "",
      ].join("\n"),
    ]);
  });

  test("exits with 2 when no item is given", async () => {
    const result = await cli(["show"], ROUTES);

    expect([result.code, result.stderr]).toEqual([
      2,
      [
        "afkctl: <項目> を指定してください。",
        "  使い方: afkctl show --help",
        "",
      ].join("\n"),
    ]);
  });
});
