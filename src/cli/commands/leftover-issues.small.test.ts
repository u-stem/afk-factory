import { describe, expect, test } from "bun:test";

import { cli, json, leftoverIssue } from "@/cli/fakes.test-support";
import type { LeftoverIssue } from "@/shared/api-types";

function routes(items: readonly LeftoverIssue[] = [leftoverIssue()]) {
  return { "GET /api/work-items/leftover-issues": json({ items }) };
}

describe("afktory leftover-issues", () => {
  test("lists the items whose source Issue is left", async () => {
    const result = await cli(["leftover-issues"], routes());

    expect(result.stdout.split("\n")[1]).toContain("acme/web#7");
  });

  test("does not print the text that the agent wrote in the table", async () => {
    const result = await cli(["leftover-issues"], routes(), {
      outIsTty: true,
    });

    expect(result.stdout).not.toContain("MARK-");
  });

  test("tells how to read the parts on the standard error", async () => {
    const result = await cli(["leftover-issues"], routes());

    expect(result.stderr).toContain("afktory show <番号>");
  });

  test("says that nothing is left, without a hint", async () => {
    const result = await cli(["leftover-issues"], routes([]));

    expect([result.stdout, result.stderr]).toEqual([
      "マージの後に残っている元の Issue はありません。\n",
      "",
    ]);
  });

  test("prints the answer as it is with --json on a terminal", async () => {
    const result = await cli(["leftover-issues", "--json"], routes(), {
      outIsTty: true,
    });

    expect(JSON.parse(result.stdout)).toEqual({ items: [leftoverIssue()] });
  });

  test("does not print the text that the agent wrote with --json outside a terminal", async () => {
    const result = await cli(["leftover-issues", "--json"], routes());

    expect(result.stdout).not.toContain("MARK-");
  });

  test("tells with --json that it withheld the text", async () => {
    const result = await cli(["leftover-issues", "--json"], routes());

    expect(JSON.parse(result.stdout)).toMatchObject({
      reviewResultWithheld: true,
    });
  });

  test("does not tell with --json that it withheld a text when there is none", async () => {
    const result = await cli(["leftover-issues", "--json"], routes([]));

    expect(JSON.parse(result.stdout)).toEqual({ items: [] });
  });
});
