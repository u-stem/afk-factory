import { describe, expect, test } from "bun:test";

import { auditProposals, cli, json } from "@/cli/fakes.test-support";

describe("afkctl audits", () => {
  test("lists the proposals of the whole time, with the audits first", async () => {
    const result = await cli(["audits"], {
      "GET /api/audit-proposals": json(auditProposals()),
    });

    expect(result.stdout.split("\n").slice(0, 3)).toEqual([
      "監査 5 件（問題なし 2 件、指摘あり 3 件）",
      "",
      expect.stringContaining("番号"),
    ]);
  });

  test("says that the period has no proposal", async () => {
    const result = await cli(["audits"], {
      "GET /api/audit-proposals": json(auditProposals({ proposals: [] })),
    });

    expect(result.stdout).toBe(
      "監査 5 件（問題なし 2 件、指摘あり 3 件）\nこの期間に、監査が挙げた改善の案はありません。\n",
    );
  });

  test("sends the dates", async () => {
    const result = await cli(
      ["audits", "--since", "2026-12-01", "--until", "2026-12-06"],
      {
        "GET /api/audit-proposals?since=2026-12-01&until=2026-12-06":
          json(auditProposals()),
      },
    );

    expect(result.code).toBe(0);
  });

  test("prints the response as it is with --json", async () => {
    const report = auditProposals();

    const result = await cli(["audits", "--json"], {
      "GET /api/audit-proposals": json(report),
    });

    expect(JSON.parse(result.stdout)).toEqual(report);
  });

  test("writes nothing to the standard error on success", async () => {
    const result = await cli(["audits"], {
      "GET /api/audit-proposals": json(auditProposals()),
    });

    expect(result.stderr).toBe("");
  });

  test("shows the evidence of one proposal by its number", async () => {
    const result = await cli(["audits", "3"], {
      "GET /api/audit-proposals": json(auditProposals()),
    });

    expect(result.stdout.split("\n")[0]).toBe("#3  レビューに差分を渡す");
  });

  test("accepts the number with a number sign", async () => {
    const result = await cli(["audits", "#5"], {
      "GET /api/audit-proposals": json(auditProposals()),
    });

    expect(result.stdout.split("\n")[0]).toBe(
      "#5  テストの期待値を書き換えさせない",
    );
  });

  test("reads a number with a leading zero as the number, like an item", async () => {
    const result = await cli(["audits", "03"], {
      "GET /api/audit-proposals": json(auditProposals()),
    });

    expect(result.stdout.split("\n")[0]).toBe("#3  レビューに差分を渡す");
  });

  test("exits with 1 for zero, which no proposal has", async () => {
    const result = await cli(["audits", "0"], {
      "GET /api/audit-proposals": json(auditProposals()),
    });

    expect(result.code).toBe(1);
  });

  test("sends the dates when it shows the evidence", async () => {
    const result = await cli(["audits", "3", "--since", "2026-12-01"], {
      "GET /api/audit-proposals?since=2026-12-01": json(auditProposals()),
    });

    expect(result.code).toBe(0);
  });

  test("prints the one proposal as it is with --json", async () => {
    const report = auditProposals();

    const result = await cli(["audits", "3", "--json"], {
      "GET /api/audit-proposals": json(report),
    });

    expect(JSON.parse(result.stdout)).toEqual(report.proposals[0]);
  });

  test("exits with 1 for a proposal that the period does not have", async () => {
    const result = await cli(["audits", "9"], {
      "GET /api/audit-proposals": json(auditProposals()),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afkctl: 案 #9 は、この期間に見つかりません。\n  afkctl audits で、この期間の案の番号を確かめてください。\n",
    ]);
  });

  test.each([
    ["a word", "three"],
    ["a negative number", "-3"],
    ["a number with a letter", "3a"],
  ])("exits with 2 before asking the server for %s", async (_case, text) => {
    const result = await cli(["audits", "--", text], {});

    expect([result.code, result.calls]).toEqual([2, []]);
  });

  test.each([
    ["a date in the wrong shape", ["--since", "12/01"]],
    ["a date that is not in the calendar", ["--until", "2026-02-30"]],
    [
      "a start after the end",
      ["--since", "2026-12-06", "--until", "2026-12-01"],
    ],
  ])("exits with 2 before asking the server for %s", async (_case, options) => {
    const result = await cli(["audits", ...options], {});

    expect([result.code, result.calls]).toEqual([2, []]);
  });

  test("exits with 2 for a second positional", async () => {
    const result = await cli(["audits", "3", "4"], {});

    expect([result.code, result.calls]).toEqual([2, []]);
  });

  test("exits with 1 when the server cannot be reached", async () => {
    const result = await cli(
      ["audits"],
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
