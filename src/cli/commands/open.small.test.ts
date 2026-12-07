import { describe, expect, test } from "bun:test";

import { cli, json, summary } from "@/cli/fakes.test-support";
import type { OpenResult } from "@/cli/opener";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "ログインを直す",
});

const ROUTES = {
  "GET /api/work-items": json({
    items: [ITEM],
    doneCount: 0,
    doneCountByProduct: {},
  }),
};

// 開く URL を記録して、決めた結果を返す入出力を作る。
function opener(result: OpenResult = { kind: "ok" }) {
  const opened: string[] = [];
  return {
    opened,
    overrides: {
      openUrl: async (url: string) => {
        opened.push(url);
        return result;
      },
    },
  };
}

describe("afkctl open", () => {
  test("opens the screen of the item", async () => {
    const { opened, overrides } = opener();

    const result = await cli(["open", "16"], ROUTES, overrides);

    expect([result.code, result.stdout, opened]).toEqual([
      0,
      "#16 「ログインを直す」の画面をブラウザで開きました。\n",
      [`http://127.0.0.1:23500/items/${ITEM.id}`],
    ]);
  });

  test("opens the entrance of the screen without an item", async () => {
    const { opened, overrides } = opener();

    const result = await cli(["open"], {}, overrides);

    expect([result.code, result.stdout, opened, result.calls]).toEqual([
      0,
      "画面をブラウザで開きました。\n",
      ["http://127.0.0.1:23500"],
      [],
    ]);
  });

  test("opens the URL of the server it is told to use", async () => {
    const { opened, overrides } = opener();

    await cli(
      ["open"],
      {},
      {
        ...overrides,
        env: { AFK_FACTORY_URL: "http://localhost:23501" },
      },
    );

    expect(opened).toEqual(["http://localhost:23501"]);
  });

  test("opens nothing when the item cannot be found", async () => {
    const { opened, overrides } = opener();

    const result = await cli(["open", "99"], ROUTES, {
      ...overrides,
    });

    expect([result.code, opened]).toEqual([1, []]);
  });

  test.each([
    [
      "an OS that has no way to open",
      { kind: "unsupported", platform: "win32" },
      "afkctl: この OS（win32）では、ブラウザを開けません。",
    ],
    [
      "a missing command",
      { kind: "missing", command: "xdg-open" },
      "afkctl: ブラウザを開く xdg-open が見つかりません。",
    ],
    [
      "a command that failed",
      { kind: "failed", command: "open" },
      "afkctl: open が失敗しました。",
    ],
  ] as const)(
    "tells the URL to open by hand for %s",
    async (_case, outcome, first) => {
      const { overrides } = opener(outcome);

      const result = await cli(["open"], {}, overrides);

      expect([result.code, result.stderr.split("\n").slice(0, 2)]).toEqual([
        1,
        [
          first,
          "  この URL を、ブラウザで開いてください: http://127.0.0.1:23500",
        ],
      ]);
    },
  );
});
