import { describe, expect, test } from "bun:test";

import { auditProposals, cli, json, noContent } from "@/cli/fakes.test-support";

describe("afkctl audits", () => {
  test("lists the proposals of the whole time, with the audits first", async () => {
    const result = await cli(["audits"], {
      "GET /api/audit-proposals": json(auditProposals()),
    });

    expect(result.stdout.split("\n").slice(0, 3)).toEqual([
      "監査5件（問題なし2件、指摘あり3件）",
      "",
      expect.stringContaining("番号"),
    ]);
  });

  test("says that the period has no proposal", async () => {
    const result = await cli(["audits"], {
      "GET /api/audit-proposals": json(auditProposals({ proposals: [] })),
    });

    expect(result.stdout).toBe(
      "監査5件（問題なし2件、指摘あり3件）\nこの期間に、監査が挙げた改善案はありません。\n",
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

  test("exits with 5 when the server cannot be reached", async () => {
    const result = await cli(
      ["audits"],
      {},
      {
        transport: async () => {
          throw new Error("Unable to connect");
        },
      },
    );

    expect(result.code).toBe(5);
  });
});

describe("afkctl audits accept, dismiss and reopen", () => {
  const ROUTE = "PATCH /api/audit-proposals/3";

  test.each([
    ["accept", "accepted"],
    ["dismiss", "dismissed"],
    ["reopen", "open"],
  ])("%s sends the treatment %s", async (word, treatment) => {
    const result = await cli(["audits", word, "3"], { [ROUTE]: noContent() });

    expect(result.calls.map((call) => call.body)).toEqual([
      { treatment, source: "cli" },
    ]);
  });

  test.each([
    ["accept", "案 #3 の扱いを「対応する」にしました。\n"],
    ["dismiss", "案 #3 の扱いを「見送る」にしました。\n"],
    ["reopen", "案 #3 の扱いを「未決」にしました。\n"],
  ])("%s says what it did on the standard output", async (word, line) => {
    const result = await cli(["audits", word, "3"], { [ROUTE]: noContent() });

    expect(result.stdout).toBe(line);
  });

  test("puts a check before what it did on a terminal", async () => {
    const result = await cli(
      ["audits", "dismiss", "3"],
      { [ROUTE]: noContent() },
      { outIsTty: true, env: { NO_COLOR: "1" } },
    );

    expect(result.stdout).toBe("✓ 案 #3 の扱いを「見送る」にしました。\n");
  });

  test("advises on the standard error that an accepted proposal leads the prompt", async () => {
    const result = await cli(["audits", "accept", "3"], {
      [ROUTE]: noContent(),
    });

    expect(result.stderr).toContain("案の一覧の先頭に載ります");
  });

  test("advises that no work item was made when an accepted proposal got none", async () => {
    const result = await cli(["audits", "accept", "3"], {
      [ROUTE]: noContent(),
    });

    expect(result.stderr).toContain("作業項目は、この操作では作っていません");
  });

  test("says the number of the work item that accepting made", async () => {
    const result = await cli(["audits", "accept", "3"], {
      [ROUTE]: json({ workItem: { id: "item-94", number: 94 } }),
    });

    expect(result.stdout).toBe(
      "案 #3 の扱いを「対応する」にしました。\n案 #3 の作業項目 AFK-94 を作りました。\n",
    );
  });

  test("does not advise that no item was made when accepting made one", async () => {
    const result = await cli(["audits", "accept", "3"], {
      [ROUTE]: json({ workItem: { id: "item-94", number: 94 } }),
    });

    expect(result.stderr).not.toContain(
      "作業項目は、この操作では作っていません",
    );
  });

  test("carries the made work item with --json", async () => {
    const result = await cli(["audits", "accept", "3", "--json"], {
      [ROUTE]: json({ workItem: { id: "item-94", number: 94 } }),
    });

    expect(JSON.parse(result.stdout)).toEqual({
      number: 3,
      treatment: "accepted",
      workItem: { id: "item-94", number: 94 },
    });
  });

  test("exits with 1 and the field errors when the made item breaks a rule", async () => {
    const result = await cli(["audits", "accept", "3"], {
      [ROUTE]: json(
        { errors: [{ field: "title", code: "too_long", max: 200 }] },
        400,
      ),
    });

    expect(result.code).toBe(1);
  });

  test("advises that a dismissed proposal is left out and only counted", async () => {
    const result = await cli(["audits", "dismiss", "3"], {
      [ROUTE]: noContent(),
    });

    expect(result.stderr).toContain("回数だけ増えます");
  });

  test("gives no advice for a proposal that is reopened", async () => {
    const result = await cli(["audits", "reopen", "3"], {
      [ROUTE]: noContent(),
    });

    expect(result.stderr).toBe("");
  });

  test("exits with 0", async () => {
    const result = await cli(["audits", "accept", "3"], {
      [ROUTE]: noContent(),
    });

    expect(result.code).toBe(0);
  });

  test("accepts the number with a number sign", async () => {
    const result = await cli(["audits", "accept", "#3"], {
      [ROUTE]: noContent(),
    });

    expect(result.code).toBe(0);
  });

  test("prints the number and the treatment with --json", async () => {
    const result = await cli(["audits", "dismiss", "3", "--json"], {
      [ROUTE]: noContent(),
    });

    expect(JSON.parse(result.stdout)).toEqual({
      number: 3,
      treatment: "dismissed",
    });
  });

  test("gives no advice with --json", async () => {
    const result = await cli(["audits", "dismiss", "3", "--json"], {
      [ROUTE]: noContent(),
    });

    expect(result.stderr).toBe("");
  });

  test("exits with 1 for a proposal that does not exist", async () => {
    const result = await cli(["audits", "accept", "9"], {
      "PATCH /api/audit-proposals/9": json({ error: "Not Found" }, 404),
    });

    expect([result.code, result.stderr]).toEqual([
      1,
      "afkctl: 案 #9 は見つかりません。\n  afkctl audits で、案の番号を確かめてください。\n",
    ]);
  });

  test("writes nothing to the standard output for a proposal that does not exist", async () => {
    const result = await cli(["audits", "accept", "9"], {
      "PATCH /api/audit-proposals/9": json({ error: "Not Found" }, 404),
    });

    expect(result.stdout).toBe("");
  });

  test.each([
    ["no number", ["audits", "accept"]],
    ["a word for the number", ["audits", "accept", "three"]],
    ["a negative number", ["audits", "accept", "--", "-3"]],
    ["a second number", ["audits", "accept", "3", "4"]],
    ["--since", ["audits", "accept", "3", "--since", "2026-12-01"]],
    ["--until", ["audits", "dismiss", "3", "--until", "2026-12-06"]],
  ])("exits with 2 before asking the server for %s", async (_case, argv) => {
    const result = await cli(argv, {});

    expect([result.code, result.calls]).toEqual([2, []]);
  });

  test("exits with 2 for a word that is not a treatment word, as for a number it cannot read", async () => {
    const result = await cli(["audits", "later", "3"], {});

    expect([result.code, result.calls]).toEqual([2, []]);
  });

  test("exits with 5 when the connection for the change is refused", async () => {
    const result = await cli(
      ["audits", "accept", "3"],
      {},
      {
        transport: async () => {
          throw Object.assign(new TypeError("Unable to connect"), {
            code: "ECONNREFUSED",
          });
        },
      },
    );

    expect(result.code).toBe(5);
  });
});
