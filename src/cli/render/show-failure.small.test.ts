import { describe, expect, test } from "bun:test";

import type { Run } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import { detail, NOW, run, TIME_ZONE } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import { renderDetail } from "@/cli/render/show";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

function show(runs: readonly Run[], env: RenderEnv = PLAIN): string[] {
  const item = detail({ number: 108, status: "failed" });
  return renderDetail(
    toSafe(item),
    toSafe(runs),
    [],
    env,
    `http://127.0.0.1:23500/items/${item.id}`,
    false,
  );
}

// 実行の節の行。見出しの次から最後まで。
function runLinesOf(lines: readonly string[]): string[] {
  return lines.slice(lines.findIndex((line) => line.startsWith("実行")) + 1);
}

describe("the end of the failure detail under a run", () => {
  test("prints the detail of a failed run under its reason, with a border", () => {
    const lines = show([
      run({
        result: "failed",
        phase: "publishing",
        failureKind: "publish_failed",
        failureDetail: "gh pr create failed:\nHTTP 502: Bad Gateway\n",
      }),
    ]);

    expect(runLinesOf(lines).slice(2)).toEqual([
      "    │ gh pr create failed:",
      "    │ HTTP 502: Bad Gateway",
    ]);
  });

  test("prints only the last lines of a long detail, and tells how many it left out", () => {
    const output = Array.from(
      { length: 20 },
      (_, index) => `line ${index + 1}`,
    );
    const lines = runLinesOf(
      show([
        run({
          result: "failed",
          failureKind: "checks_failed",
          failedCheck: "test",
          failureDetail: `check test failed:\n${output.join("\n")}`,
        }),
      ]),
    );

    expect(lines.slice(2)).toEqual([
      "    通らなかった検証: test",
      "    先頭の12行を省きました。全文: afktory show 108 --json",
      "    │ line 13",
      "    │ line 14",
      "    │ line 15",
      "    │ line 16",
      "    │ line 17",
      "    │ line 18",
      "    │ line 19",
      "    │ line 20",
    ]);
  });

  // サーバーは、足りない署名を、何行あっても1行で書く(`run-work-item-verify.ts` の `signatureProblems`)。
  test("keeps the output of the failed check above commits without a signature of several lines", () => {
    const unsigned = `commits without the commit signature: ccccccc (the signature: ${JSON.stringify("a\nb\nc\nd\ne\nf\ng\nh\ni\nj")})`;
    const lines = show([
      run({
        result: "failed",
        failureKind: "checks_failed",
        failedCheck: "test",
        failureDetail: `check test failed:\n1 fail\n\n${unsigned}`,
      }),
    ]);

    expect(lines.slice(-4)).toEqual([
      "    通らなかった検証: test",
      "    │ 1 fail",
      "    │",
      `    │ ${unsigned}`,
    ]);
  });

  test("prints the detail of a run that stopped to wait for input", () => {
    const lines = show([
      run({
        result: "failed",
        failureKind: "checks_failed",
        inputRequest: {
          id: "stop-1",
          state: "unanswered",
          hasAgentMessage: true,
        },
        failureDetail: "The fix run did not start.\n\nAll files | 99.99 | 100",
      }),
    ]);

    expect(lines).toContain("    │ All files | 99.99 | 100");
    expect(lines).toContain("    │");
  });

  test("prints the failed check even without a detail", () => {
    const lines = show([
      run({
        result: "failed",
        failureKind: "checks_failed",
        failedCheck: "lint",
        failureDetail: "   \n",
      }),
    ]);

    expect(lines.at(-1)).toBe("    通らなかった検証: lint");
  });

  test("leaves out the heading of a failed check that printed nothing", () => {
    const lines = show([
      run({
        result: "failed",
        failureKind: "checks_failed",
        failedCheck: "lint",
        failureDetail: "check lint failed:\n",
      }),
    ]);

    expect(lines.at(-1)).toBe("    通らなかった検証: lint");
  });

  test("leaves out the heading of the failed check, which its own line names", () => {
    const lines = show([
      run({
        result: "failed",
        failureKind: "checks_failed",
        failedCheck: "test",
        failureDetail: "check test failed:\n1 fail",
      }),
    ]);

    expect(lines.slice(-2)).toEqual([
      "    通らなかった検証: test",
      "    │ 1 fail",
    ]);
  });

  test("leaves out the fixed sentence of a run that made no commits", () => {
    const lines = show([
      run({
        result: "failed",
        failureKind: "no_commits",
        failureDetail: "the agent made no commits",
      }),
    ]);

    expect(lines.join("\n")).not.toContain("│ the agent made no commits");
  });

  test("prints nothing more for a run that did not fail", () => {
    const lines = show([
      run({ result: "succeeded", failureDetail: "the report was not written" }),
    ]);

    expect(lines.join("\n")).not.toContain("│ the report");
  });

  test("cuts a long line at the width, and turns a tab into spaces", () => {
    const lines = show(
      [
        run({
          result: "failed",
          failureKind: "checks_failed",
          failureDetail: `a\tb\n${"x".repeat(60)}\n${"─".repeat(30)}`,
        }),
      ],
      { ...PLAIN, width: 30 },
    );

    expect(lines).toContain("    │ a       b");
    expect(lines).toContain(`    │ ${"x".repeat(21)}…`);
    // 罫線と省略記号は、全角で出す端末に合わせて、2桁と数える。
    expect(lines).toContain(`    │ ${"─".repeat(10)}…`);
  });

  test("cannot fake a line outside the border with a line break", () => {
    const lines = show([
      run({
        result: "failed",
        failureKind: "checks_failed",
        failureDetail: "a\r\n実行 9\n",
      }),
    ]);

    expect(lines).toContain("    │ 実行 9");
    expect(
      lines.filter((line) => line.includes("実行 9") && !line.includes("│")),
    ).toEqual([]);
  });
});
