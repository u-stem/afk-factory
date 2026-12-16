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

  test("sends the Claude Code version", async () => {
    const result = await cli(["failures", "--claude-code-version", "2.1.348"], {
      "GET /api/repeated-failures?claudeCodeVersion=2.1.348":
        json(repeatedFailures()),
    });

    expect(result.code).toBe(0);
  });

  test("names the version in the line that says no failure repeated", async () => {
    const result = await cli(["failures", "--claude-code-version", "2.1.348"], {
      "GET /api/repeated-failures?claudeCodeVersion=2.1.348": json(
        repeatedFailures({ groups: [] }),
      ),
    });

    expect(result.stdout).toBe(
      "この期間に Claude Code 2.1.348 で同じ失敗が 3 回以上あったものはありません。\n",
    );
  });

  test("exits with 2 when the server refuses the version", async () => {
    const result = await cli(["failures", "--claude-code-version", "a b"], {
      "GET /api/repeated-failures?claudeCodeVersion=a+b": json(
        { errors: [{ field: "claudeCodeVersion", code: "invalid_type" }] },
        400,
      ),
    });

    expect(result.code).toBe(2);
  });

  test("echoes the version the server refuses", async () => {
    const result = await cli(["failures", "--claude-code-version", "a b"], {
      "GET /api/repeated-failures?claudeCodeVersion=a+b": json(
        { errors: [{ field: "claudeCodeVersion", code: "invalid_type" }] },
        400,
      ),
    });

    expect(result.stderr).toContain("--claude-code-version を読めません: a b");
  });

  test("explains the shape of a version the server refuses", async () => {
    const result = await cli(["failures", "--claude-code-version", "a b"], {
      "GET /api/repeated-failures?claudeCodeVersion=a+b": json(
        { errors: [{ field: "claudeCodeVersion", code: "invalid_type" }] },
        400,
      ),
    });

    expect(result.stderr).toContain("40 文字以内");
  });

  test("leaves control characters of the refused version out of the message", async () => {
    const result = await cli(
      ["failures", "--claude-code-version", "a\u001b[31mb"],
      {
        "GET /api/repeated-failures?claudeCodeVersion=a%1B%5B31mb": json(
          { errors: [{ field: "claudeCodeVersion", code: "invalid_type" }] },
          400,
        ),
      },
    );

    expect(result.stderr).toContain("を読めません: a[31mb");
  });

  test("reports the fields of any other refusal as input errors", async () => {
    const result = await cli(["failures", "--claude-code-version", "2.1.348"], {
      "GET /api/repeated-failures?claudeCodeVersion=2.1.348": json(
        { errors: [{ field: "until", code: "invalid_type" }] },
        400,
      ),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      expect.stringContaining("入力に誤りがあります。"),
    ]);
  });

  test("does not blame the version option when no version was sent", async () => {
    const result = await cli(["failures"], {
      "GET /api/repeated-failures": json(
        { errors: [{ field: "claudeCodeVersion", code: "invalid_type" }] },
        400,
      ),
    });

    expect(result.stderr).toContain("入力に誤りがあります。");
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
