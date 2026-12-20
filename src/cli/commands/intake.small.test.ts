import { describe, expect, test } from "bun:test";

import { cli, json } from "@/cli/fakes.test-support";

function read(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    enabled: true,
    reading: true,
    held: false,
    lastReadAt: null,
    failed: false,
    ...overrides,
  };
}

describe("afkctl intake", () => {
  test("asks to read and shows the state of each kind", async () => {
    const result = await cli(["intake"], {
      "POST /api/github-intake": json({
        issues: read({ lastReadAt: "2026-12-07T03:00:00.000Z" }),
        pullRequests: read({
          reading: false,
          lastReadAt: "2026-12-07T03:10:00.000Z",
          failed: true,
        }),
      }),
    });

    expect([result.code, result.stdout, result.calls[0]?.body]).toEqual([
      0,
      "Issue  読んでいます  最後に読んだのは 12月7日 12:00\n" +
        "PR  読み終えました  最後に読んだのは 12月7日 12:10（読めなかったリポジトリがあります）\n",
      {},
    ]);
  });

  test("shows a kind that has not been read since the server started", async () => {
    const result = await cli(["intake"], {
      "POST /api/github-intake": json({
        issues: read(),
        pullRequests: read({ enabled: false, reading: false }),
      }),
    });

    expect([result.stdout, result.stderr]).toEqual([
      "Issue  読んでいます\nPR  設定で切れているので、読みません\n",
      "",
    ]);
  });

  test("shows a kind that waits for the hold of new work to end", async () => {
    const result = await cli(["intake"], {
      "POST /api/github-intake": json({
        issues: read({ reading: false, held: true }),
        pullRequests: read({ enabled: false, reading: false }),
      }),
    });

    expect(result.stdout).toBe(
      "Issue  新しい作業を止めているので、止めが解けてから読みます\n" +
        "PR  設定で切れているので、読みません\n",
    );
  });

  test("tells where to turn the reads on when both are off", async () => {
    const result = await cli(["intake"], {
      "POST /api/github-intake": json({
        issues: read({ enabled: false, reading: false }),
        pullRequests: read({ enabled: false, reading: false }),
      }),
    });

    expect(result.stderr).toContain("設定の画面の「GitHub」のページで入れます");
  });

  test("prints the response as it is with --json", async () => {
    const body = { issues: read(), pullRequests: read() };

    const result = await cli(["intake", "--json"], {
      "POST /api/github-intake": json(body),
    });

    expect(JSON.parse(result.stdout)).toEqual(body);
  });
});
