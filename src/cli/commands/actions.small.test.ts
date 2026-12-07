import { describe, expect, test } from "bun:test";

import {
  cli,
  detail,
  json,
  noContent,
  type Route,
  summary,
} from "@/cli/fakes.test-support";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "ログインを直す",
  status: "failed",
});
const OTHER = summary({
  id: "0192ce07-0000-7000-8000-000000000012",
  number: 12,
  title: "別の項目",
});

const LISTS: Record<string, Route> = {
  "GET /api/work-items": json({
    items: [ITEM, OTHER],
    doneCount: 0,
    doneCountByProduct: {},
  }),
};

describe("the commands that change the status", () => {
  test.each([
    [
      "hold",
      "#16 「ログインを直す」を保留にしました。\n保留を解くには: afkctl release 16\n",
    ],
    ["release", "#16 「ログインを直す」の保留を解きました。\n"],
    [
      "pause",
      "#16 「ログインを直す」を一時停止しました。\n続けるには: afkctl resume 16\n",
    ],
    ["resume", "#16 「ログインを直す」の再開を受け付けました。\n"],
    [
      "cancel",
      "#16 「ログインを直す」を中止しました。\n元に戻すには: afkctl uncancel 16\n",
    ],
    ["uncancel", "#16 「ログインを直す」の中止を元に戻しました。\n"],
    ["retry", "#16 「ログインを直す」をやり直します。待機中に戻しました。\n"],
  ])("%s tells what was done", async (action, stdout) => {
    const result = await cli([action, "16"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/${action}`]: noContent(),
    });

    expect([result.code, result.stdout]).toEqual([0, stdout]);
  });

  test.each([
    "hold",
    "release",
    "pause",
    "resume",
    "cancel",
    "uncancel",
    "retry",
  ])("%s sends an empty JSON body", async (action) => {
    const result = await cli([action, "16"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/${action}`]: noContent(),
    });

    expect(result.calls.at(-1)?.body).toEqual({});
  });

  test("tells the status when the item cannot be changed now", async () => {
    const result = await cli(["hold", "16"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/hold`]: json(
        { error: "Conflict" },
        409,
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      ["afkctl: この項目は今、保留にできません。", "  今の状態: 失敗", ""].join(
        "\n",
      ),
    ]);
  });

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(["pause", "16"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/pause`]: json(
        { error: "Not Found" },
        404,
      ),
    });

    expect(result.code).toBe(1);
  });
});

describe("afkctl delete", () => {
  test("deletes the item and shows the command to bring it back", async () => {
    const result = await cli(["delete", "16"], {
      ...LISTS,
      [`DELETE /api/work-items/${ITEM.id}`]: noContent(),
    });

    expect([result.code, result.stdout]).toEqual([
      0,
      [
        "#16 「ログインを直す」を削除しました。30 日の間は、戻せます。",
        `元に戻すには: afkctl restore ${ITEM.id}`,
        "",
      ].join("\n"),
    ]);
  });

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(["delete", "16"], {
      ...LISTS,
      [`DELETE /api/work-items/${ITEM.id}`]: json({ error: "Not Found" }, 404),
    });

    expect(result.code).toBe(1);
  });
});

describe("afkctl restore", () => {
  const ROUTES: Record<string, Route> = {
    [`POST /api/work-items/${ITEM.id}/restore`]: noContent(),
    [`GET /api/work-items/${ITEM.id}`]: json(
      detail({ id: ITEM.id, number: 16, title: "ログインを直す" }),
    ),
  };

  test("restores the item and names it", async () => {
    const result = await cli(["restore", ITEM.id], ROUTES);

    expect([result.code, result.stdout]).toEqual([
      0,
      "#16 「ログインを直す」を元に戻しました。\n",
    ]);
  });

  test("names the item by its id when it cannot be read back", async () => {
    const result = await cli(["restore", ITEM.id], {
      ...ROUTES,
      [`GET /api/work-items/${ITEM.id}`]: json({ error: "Not Found" }, 404),
    });

    expect(result.stdout).toBe(`${ITEM.id}を元に戻しました。\n`);
  });

  test.each([
    ["a number", "16"],
    ["the start of an id", "0192ce07"],
  ])("asks for a full id when given %s", async (_case, text) => {
    const result = await cli(["restore", text], ROUTES);

    expect([result.code, result.calls]).toEqual([2, []]);
  });

  test("exits with 1 when the item cannot be restored", async () => {
    const result = await cli(["restore", ITEM.id], {
      [`POST /api/work-items/${ITEM.id}/restore`]: json(
        { error: "Not Found" },
        404,
      ),
    });

    expect(result.code).toBe(1);
  });
});

describe("afkctl move", () => {
  test("puts the item at the top", async () => {
    const result = await cli(["move", "16", "--top"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/move`]: noContent(),
    });

    expect([result.stdout, result.calls.at(-1)?.body]).toEqual([
      "#16 「ログインを直す」を先頭に移しました。\n",
      { afterId: null },
    ]);
  });

  test("puts the item after another one", async () => {
    const result = await cli(["move", "16", "--after", "12"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/move`]: noContent(),
    });

    expect([result.stdout, result.calls.at(-1)?.body]).toEqual([
      "#16 「ログインを直す」を #12 の後ろに移しました。\n",
      { afterId: OTHER.id },
    ]);
  });

  test("exits with 1 when the item to put it after is gone", async () => {
    const result = await cli(["move", "16", "--after", "12"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/move`]: json(
        { error: "Conflict" },
        409,
      ),
    });

    expect(result.code).toBe(1);
  });

  test("exits with 1 when the item is gone", async () => {
    const result = await cli(["move", "16", "--top"], {
      ...LISTS,
      [`POST /api/work-items/${ITEM.id}/move`]: json(
        { error: "Not Found" },
        404,
      ),
    });

    expect(result.code).toBe(1);
  });

  test.each([
    ["neither --after nor --top", ["move", "16"]],
    ["both --after and --top", ["move", "16", "--after", "12", "--top"]],
    ["the same item", ["move", "16", "--after", "16"]],
  ])("exits with 2 for %s", async (_case, argv) => {
    const result = await cli(argv, LISTS);

    expect(result.code).toBe(2);
  });
});
