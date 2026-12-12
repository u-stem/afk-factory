import { describe, expect, test } from "bun:test";

import { cli, json, repeatedFailures } from "@/cli/fakes.test-support";

describe("afkctl failures", () => {
  test("shows the failures that repeat in the whole time", async () => {
    const result = await cli(["failures"], {
      "GET /api/repeated-failures": json(repeatedFailures()),
    });

    expect(result.stdout.split("\n")[1]).toContain("acme/web");
  });

  test("says that no failure repeated", async () => {
    const result = await cli(["failures"], {
      "GET /api/repeated-failures": json(repeatedFailures({ groups: [] })),
    });

    expect(result.stdout).toBe(
      "この期間に同じ失敗が 3 回以上あったものはありません。\n",
    );
  });

  test("sends the dates", async () => {
    const result = await cli(
      ["failures", "--since", "2026-12-01", "--until", "2026-12-06"],
      {
        "GET /api/repeated-failures?since=2026-12-01&until=2026-12-06":
          json(repeatedFailures()),
      },
    );

    expect(result.code).toBe(0);
  });

  test("prints the response as it is with --json", async () => {
    const report = repeatedFailures();

    const result = await cli(["failures", "--json"], {
      "GET /api/repeated-failures": json(report),
    });

    expect(JSON.parse(result.stdout)).toEqual(report);
  });

  test("writes nothing to the standard error on success", async () => {
    const result = await cli(["failures"], {
      "GET /api/repeated-failures": json(repeatedFailures()),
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
  ])("exits with 2 before asking the server for %s", async (_case, options) => {
    const result = await cli(["failures", ...options], {});

    expect([result.code, result.calls]).toEqual([2, []]);
  });

  test("exits with 2 for a word that is not an option", async () => {
    const result = await cli(["failures", "2026-12-01"], {});

    expect([result.code, result.calls]).toEqual([2, []]);
  });

  test("exits with 1 when the server cannot be reached", async () => {
    const result = await cli(
      ["failures"],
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
