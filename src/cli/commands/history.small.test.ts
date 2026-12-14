import { describe, expect, test } from "bun:test";

import { cli, json, settingChanges } from "@/cli/fakes.test-support";

describe("afkctl history", () => {
  test("shows the newest change first", async () => {
    const result = await cli(["history"], {
      "GET /api/setting-changes?limit=50": json(settingChanges()),
    });

    expect(result.stdout.split("\n")[1]).toContain("acme/old（リポジトリ）");
  });

  test("says that nothing changed in the period", async () => {
    const result = await cli(["history"], {
      "GET /api/setting-changes?limit=50": json(settingChanges({ items: [] })),
    });

    expect(result.stdout).toBe("この期間に設定の変更はありません。\n");
  });

  test("sends the dates and the limit", async () => {
    const result = await cli(
      ["history", "--since", "2026-12-01", "--until", "2026-12-06", "-L", "5"],
      {
        "GET /api/setting-changes?limit=5&since=2026-12-01&until=2026-12-06":
          json(settingChanges()),
      },
    );

    expect(result.code).toBe(0);
  });

  test("prints the response as it is with --json", async () => {
    const history = settingChanges();

    const result = await cli(["history", "--json"], {
      "GET /api/setting-changes?limit=50": json(history),
    });

    expect(JSON.parse(result.stdout)).toEqual(history);
  });

  test("writes nothing to the standard error on success", async () => {
    const result = await cli(["history"], {
      "GET /api/setting-changes?limit=50": json(settingChanges()),
    });

    expect(result.stderr).toBe("");
  });

  test("tells how to read the older changes on the standard error", async () => {
    const result = await cli(["history"], {
      "GET /api/setting-changes?limit=50": json(
        settingChanges({ hasMore: true }),
      ),
    });

    expect(result.stderr).toBe(
      "さらに古い変更があります。--limit で件数を増やせます。\n",
    );
  });

  test("writes no notice with --json, so that the output stays JSON only", async () => {
    const result = await cli(["history", "--json"], {
      "GET /api/setting-changes?limit=50": json(
        settingChanges({ hasMore: true }),
      ),
    });

    expect(result.stderr).toBe("");
  });

  test.each([
    ["a date in the wrong shape", ["--since", "12/01"]],
    ["a date that is not in the calendar", ["--until", "2026-02-30"]],
    [
      "a start after the end",
      ["--since", "2026-12-06", "--until", "2026-12-01"],
    ],
    ["a limit of zero", ["--limit", "0"]],
    ["a limit above the ceiling", ["--limit", "1001"]],
    ["a limit that is not a whole number", ["--limit", "1.5"]],
  ])("exits with 2 before asking the server for %s", async (_case, options) => {
    const result = await cli(["history", ...options], {});

    expect([result.code, result.calls]).toEqual([2, []]);
  });

  test("exits with 2 for a word that is not an option", async () => {
    const result = await cli(["history", "2026-12-01"], {});

    expect([result.code, result.calls]).toEqual([2, []]);
  });

  test("exits with 1 when the server cannot be reached", async () => {
    const result = await cli(
      ["history"],
      {},
      {
        transport: async () => {
          throw new Error("Unable to connect");
        },
      },
    );

    expect(result.code).toBe(1);
  });
});
