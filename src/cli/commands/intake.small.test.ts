import { describe, expect, test } from "bun:test";

import { FAILURE_LIMIT } from "@/cli/commands/intake";
import { cli, json } from "@/cli/fakes.test-support";

function read(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    enabled: true,
    reading: true,
    held: false,
    lastReadAt: null,
    failed: false,
    failures: [],
    ...overrides,
  };
}

describe("afktory intake", () => {
  test("tells that it asked to read, with the time of the last read", async () => {
    const result = await cli(["intake"], {
      "POST /api/github-intake": json({
        issues: read({ lastReadAt: "2026-12-07T03:00:00.000Z" }),
        pullRequests: read({ lastReadAt: "2026-12-07T03:10:00.000Z" }),
      }),
    });

    expect([result.code, result.stdout, result.calls[0]?.body]).toEqual([
      0,
      "Issue  読み込みを依頼しました  最後に読み終えたのは 12月7日 12:00\n" +
        "PR  読み込みを依頼しました  最後に読み終えたのは 12月7日 12:10\n",
      {},
    ]);
  });

  test("lists what the last read could not read, and why", async () => {
    const result = await cli(["intake"], {
      "POST /api/github-intake": json({
        issues: read({
          lastReadAt: "2026-12-07T03:00:00.000Z",
          failed: true,
          failures: [
            { target: "product", name: "Blog", reason: "label_prefix_invalid" },
            { target: "repository", name: "acme/blog", reason: "gh_network" },
          ],
        }),
        pullRequests: read({ enabled: false, reading: false }),
      }),
    });

    expect(result.stdout).toBe(
      "Issue  読み込みを依頼しました  最後に読み終えたのは 12月7日 12:00\n" +
        "  その回で読めなかったものが2件あります\n" +
        "  - プロダクト「Blog」: ラベルの接頭辞が決まりに合わないので、読んでいません\n" +
        "  - acme/blog: GitHub に接続できません\n" +
        "PR  設定が無効なので、読みません\n",
    );
  });

  test("shows the first five failures and counts the rest", async () => {
    const failures = ["a", "b", "c", "d", "e", "f", "g"].map((name) => ({
      target: "repository",
      name: `acme/${name}`,
      reason: "not_reached",
    }));
    const result = await cli(["intake"], {
      "POST /api/github-intake": json({
        issues: read({
          lastReadAt: "2026-12-07T03:00:00.000Z",
          failed: true,
          failures,
        }),
        pullRequests: read({ enabled: false, reading: false }),
      }),
    });

    const lines = result.stdout.split("\n");
    expect(lines.slice(1, 3)).toEqual([
      "  その回で読めなかったものが7件あります",
      "  - acme/a: 問い合わせの回数が上限に達したので、この回は読んでいません",
    ]);
    expect(lines.slice(6, 8)).toEqual([
      "  - acme/e: 問い合わせの回数が上限に達したので、この回は読んでいません",
      "  - ほか2件",
    ]);
  });

  test("lists every failure without counting the rest when there are as many as the limit", async () => {
    const failures = Array.from({ length: FAILURE_LIMIT }, (_, index) => ({
      target: "repository",
      name: `acme/r${index}`,
      reason: "not_reached",
    }));
    const result = await cli(["intake"], {
      "POST /api/github-intake": json({
        issues: read({
          lastReadAt: "2026-12-07T03:00:00.000Z",
          failed: true,
          failures,
        }),
        pullRequests: read({ enabled: false, reading: false }),
      }),
    });

    const listed = result.stdout
      .split("\n")
      .filter((line) => line.startsWith("  - "));
    expect(listed).toHaveLength(FAILURE_LIMIT);
    expect(listed.at(-1)).toBe(
      `  - acme/r${FAILURE_LIMIT - 1}: 問い合わせの回数が上限に達したので、この回は読んでいません`,
    );
  });

  test("shows a kind that has not been read since the server started", async () => {
    const result = await cli(["intake"], {
      "POST /api/github-intake": json({
        issues: read(),
        pullRequests: read({ enabled: false, reading: false }),
      }),
    });

    expect([result.stdout, result.stderr]).toEqual([
      "Issue  読み込みを依頼しました\nPR  設定が無効なので、読みません\n",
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
        "PR  設定が無効なので、読みません\n",
    );
  });

  test("tells where to turn the reads on when both are off", async () => {
    const result = await cli(["intake"], {
      "POST /api/github-intake": json({
        issues: read({ enabled: false, reading: false }),
        pullRequests: read({ enabled: false, reading: false }),
      }),
    });

    expect(result.stderr).toContain(
      "Issue からの追加は設定の「GitHub」で、PR のレビューは設定の「レビュー」で入れます",
    );
  });

  test("prints the response as it is with --json", async () => {
    const body = { issues: read(), pullRequests: read() };

    const result = await cli(["intake", "--json"], {
      "POST /api/github-intake": json(body),
    });

    expect(JSON.parse(result.stdout)).toEqual(body);
  });
});
