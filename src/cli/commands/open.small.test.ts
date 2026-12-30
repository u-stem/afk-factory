import { describe, expect, test } from "bun:test";

import { openCommand } from "@/cli/commands/open";
import { cli, fakeContext, json, summary } from "@/cli/fakes.test-support";
import type { OpenResult } from "@/cli/opener";

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "ログインを直す",
});

const CODE = { "POST /api/sign-in/codes": json({ code: "once" }, 201) };

const ROUTES = {
  ...CODE,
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
      "AFK-16 「ログインを直す」の画面をブラウザで開きました。\n",
      [`http://127.0.0.1:23500/items/${ITEM.id}#sign-in=once`],
    ]);
  });

  test("opens the entrance of the screen without an item", async () => {
    const { opened, overrides } = opener();

    const result = await cli(["open"], CODE, overrides);

    expect([result.code, result.stdout, opened]).toEqual([
      0,
      "画面をブラウザで開きました。\n",
      ["http://127.0.0.1:23500/#sign-in=once"],
    ]);
  });

  test("opens the URL of the server it is told to use", async () => {
    const { opened, overrides } = opener();

    await cli(["open"], CODE, {
      ...overrides,
      env: { AFK_FACTORY_URL: "http://localhost:23501" },
    });

    expect(opened).toEqual(["http://127.0.0.1:23501/#sign-in=once"]);
  });

  // 既定でないブラウザでサインインするための形。開くはずの URL を、そのまま出す。
  test("prints the URL with a code instead of opening it", async () => {
    const { opened, overrides } = opener();

    const result = await cli(["open", "--no-browser"], CODE, overrides);

    expect([result.code, result.stdout, opened]).toEqual([
      0,
      "http://127.0.0.1:23500/#sign-in=once\n",
      [],
    ]);
  });

  test("prints the URL of the item", async () => {
    const result = await cli(["open", "16", "--no-browser"], ROUTES);

    expect(result.stdout).toBe(
      `http://127.0.0.1:23500/items/${ITEM.id}#sign-in=once\n`,
    );
  });

  test("prints the URL without a code when it cannot make one", async () => {
    const refused = {
      "POST /api/sign-in/codes": json({ error: "Unauthorized" }, 401),
    };

    const result = await cli(["open", "--no-browser"], refused);

    expect([result.code, result.stdout, result.stderr.split("\n")[0]]).toEqual([
      0,
      "http://127.0.0.1:23500\n",
      "サインインの番号を作れなかったので、番号のない URL を表示します。AFK Factory がアクセスキーを受け付けませんでした（HTTP 401、http://127.0.0.1:23500）。",
    ]);
  });

  test("opens the screen without a code when it cannot make one", async () => {
    const { opened, overrides } = opener();

    const result = await cli(["open"], {}, overrides);

    expect([result.code, opened]).toEqual([0, ["http://127.0.0.1:23500"]]);
  });

  test("says why the screen was opened without a code", async () => {
    const { overrides } = opener();
    const refused = {
      "POST /api/sign-in/codes": json({ error: "Unauthorized" }, 401),
    };

    const result = await cli(["open"], refused, overrides);

    expect(result.stderr.split("\n")[0]).toBe(
      "サインインの番号を作れなかったので、URL だけを開きます。AFK Factory がアクセスキーを受け付けませんでした（HTTP 401、http://127.0.0.1:23500）。",
    );
  });

  test("gives the next step for the reason", async () => {
    const { overrides } = opener();
    const refused = {
      "POST /api/sign-in/codes": json({ error: "Unauthorized" }, 401),
    };

    const result = await cli(["open"], refused, overrides);

    expect(result.stderr).toContain(
      "ファイルがなければ、サーバーを起こし直すと作られます。",
    );
  });

  test("names the key file of port 80 for a URL without a port", async () => {
    const { overrides } = opener();
    const refused = {
      "POST /api/sign-in/codes": json({ error: "Unauthorized" }, 401),
    };

    const result = await cli(["open"], refused, {
      ...overrides,
      env: { AFK_FACTORY_URL: "http://127.0.0.1", XDG_DATA_HOME: "/data" },
    });

    expect(result.stderr).toContain("/data/afk-factory/access-keys/80");
  });

  // `AfkApi` の失敗は `CliError` である。ほかの例外は、誤りなので、隠さずに投げる。
  test("passes on an error that is not a failure of the request", async () => {
    const { context } = fakeContext();
    const broken = {
      ...context,
      api: {
        ...context.api,
        createSignInCode: async () => {
          throw new Error("broken");
        },
      },
    };

    const thrown = await openCommand
      .run({ positionals: [], values: {} }, broken)
      .catch((error: unknown) => error);

    expect(thrown).toEqual(new Error("broken"));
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
      "afkctl: この OS（win32）ではブラウザを開けません。",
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

      const result = await cli(["open"], CODE, overrides);

      expect([result.code, result.stderr.split("\n").slice(0, 2)]).toEqual([
        1,
        [
          first,
          "  この URL をブラウザで開いてください: http://127.0.0.1:23500",
        ],
      ]);
    },
  );
});
