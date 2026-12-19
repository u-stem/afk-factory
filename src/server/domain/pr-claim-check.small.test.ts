import { describe, expect, test } from "bun:test";

import {
  carriedOver,
  type Claim,
  type ClaimCheck,
  claimCheckSection,
  notChecked,
  NOTHING_TO_CHECK,
} from "@/server/domain/pr-claim-check";

function claim(quote: string): Claim {
  return { quote, verdict: "unsupported", source: "rule" };
}

function found(...quotes: string[]): ClaimCheck {
  return {
    outcome: "checked",
    examined: quotes.length + 2,
    claims: quotes.map(claim),
  };
}

describe("claimCheckSection", () => {
  test("writes nothing when the body held no command", () => {
    expect(claimCheckSection(NOTHING_TO_CHECK, false)).toEqual([]);
  });

  test("writes nothing for a check that was not made when the body held no command", () => {
    expect(
      claimCheckSection(
        { outcome: "failed", examined: 0, reason: "error" },
        false,
      ),
    ).toEqual([]);
  });

  test("writes the commands that no record backs, each with the reason", () => {
    expect(claimCheckSection(found("bun run e2e", "bun x y"), false)).toEqual([
      "#### 本文のコマンドの確かめ",
      "- 記録で裏づけられない: `bun run e2e` — 検証の設定にも作業ログにもない\n- 記録で裏づけられない: `bun x y` — 検証の設定にも作業ログにもない",
    ]);
  });

  test("writes that nothing was found, with the number of the commands", () => {
    expect(
      claimCheckSection({ outcome: "checked", examined: 4, claims: [] }, false),
    ).toEqual([
      "#### 本文のコマンドの確かめ",
      "- 本文のコマンド4件のうち、記録で裏づけられないものは見つかっていません",
    ]);
  });

  test.each([
    ["stand_in", "本文が、ファクトリーが代わりに置いた文のため"],
    ["log_incomplete", "作業ログが不完全なため"],
    ["error", "確かめの途中で失敗したため"],
    [
      "reused_pull_request",
      "既にあった PR を使い、その本文は確かめた文ではないため",
    ],
    ["unreadable_record", "保存した結果を読めなかったため"],
  ] as const)("writes why the check was not made (%s)", (reason, label) => {
    expect(
      claimCheckSection({ outcome: "failed", examined: 2, reason }, false),
    ).toEqual(["#### 本文のコマンドの確かめ", `- 行っていません（${label}）`]);
  });

  test("tells that the result is the one of the last push", () => {
    expect(claimCheckSection(found("bun run e2e"), true)).toEqual([
      "#### 本文のコマンドの確かめ",
      "前の push のときの結果",
      "- 記録で裏づけられない: `bun run e2e` — 検証の設定にも作業ログにもない",
    ]);
  });

  test("writes a command that holds backticks in a longer code span", () => {
    expect(claimCheckSection(found("echo `date`"), false)[1]).toBe(
      "- 記録で裏づけられない: `` echo `date` `` — 検証の設定にも作業ログにもない",
    );
  });

  test("keeps a mention, a closing word and HTML in a code span", () => {
    expect(
      claimCheckSection(found("echo @org/team Fixes #12"), false)[1],
    ).toContain("`echo @org/team Fixes #12`");
  });

  test.each([
    ["a closing tag", "echo </details>"],
    ["an opening tag", "echo <details>"],
    ["a redirect", "echo a > b"],
  ])("does not write the angle brackets of %s", (_case, command) => {
    expect(claimCheckSection(found(command), false)[1]).not.toMatch(/[<>]/);
  });

  test("keeps one closing tag of the record when a command holds a closing tag", () => {
    const text = claimCheckSection(found("echo </details>"), false).join("\n");

    expect(text.match(/<\/details\s*>/gi)).toBeNull();
  });

  test("writes a command with the angle brackets turned to full-width ones", () => {
    expect(claimCheckSection(found("echo a > b"), false)[1]).toContain(
      "`echo a ＞ b`",
    );
  });

  test("cuts a command that is longer than the limit", () => {
    expect(
      claimCheckSection(found(`bun ${"a".repeat(300)}`), false)[1],
    ).toContain(`${"a".repeat(195)}…\``);
  });

  test("writes ten lines and the number of the rest", () => {
    const check = found(
      ...Array.from({ length: 13 }, (_, n) => `bun run a${n}`),
    );

    expect(claimCheckSection(check, false)[1]?.split("\n")).toHaveLength(11);
  });

  test("writes the number of the claims that it left out", () => {
    const check = found(
      ...Array.from({ length: 13 }, (_, n) => `bun run a${n}`),
    );

    expect(claimCheckSection(check, false)[1]?.split("\n").at(-1)).toBe(
      "- ほか3件",
    );
  });

  test("writes all lines when there are ten", () => {
    const check = found(
      ...Array.from({ length: 10 }, (_, n) => `bun run a${n}`),
    );

    expect(claimCheckSection(check, false)[1]).not.toContain("ほか");
  });

  test("stops before the characters of the lines pass the limit", () => {
    const check = found(
      ...Array.from({ length: 10 }, (_, n) => `bun ${"a".repeat(190)}${n}`),
    );

    expect(claimCheckSection(check, false)[1]?.length).toBeLessThan(2_100);
  });

  test("says how many claims the limit of the characters left out", () => {
    const check = found(
      ...Array.from({ length: 10 }, (_, n) => `bun ${"a".repeat(190)}${n}`),
    );

    expect(claimCheckSection(check, false)[1]).toMatch(/\n- ほか\d+件$/);
  });

  test("does not read the reason that was stored with a claim", () => {
    const stored = {
      ...claim("bun run e2e"),
      reason: "<script>x</script>",
    };

    expect(
      claimCheckSection(
        { outcome: "checked", examined: 1, claims: [stored] },
        false,
      ).join("\n"),
    ).not.toContain("script");
  });
});

describe("notChecked", () => {
  test("keeps the number of the commands that were found", () => {
    expect(notChecked(found("bun run e2e"), "stand_in")).toEqual({
      outcome: "failed",
      examined: 3,
      reason: "stand_in",
    });
  });
});

describe("carriedOver", () => {
  test("keeps a claim whose quote is still in the body", () => {
    expect(
      carriedOver(found("bun run e2e"), "確認\n\n`bun run e2e` を流した"),
    ).toEqual(found("bun run e2e"));
  });

  test("drops a claim whose quote is gone from the body", () => {
    expect(carriedOver(found("bun run e2e"), "確認\n\n`bun test`")).toEqual({
      outcome: "checked",
      examined: 3,
      claims: [],
    });
  });

  test("keeps the claims that remain and drops the others", () => {
    expect(
      carriedOver(found("bun run a", "bun run b"), "`bun run b` だけ"),
    ).toEqual({
      outcome: "checked",
      examined: 4,
      claims: [claim("bun run b")],
    });
  });

  test("compares the quote and the body with the white space squeezed", () => {
    expect(
      carriedOver(found("bun   test  a"), "`bun test\n a` を流した"),
    ).toEqual(found("bun   test  a"));
  });

  test("keeps a check that was not made as it is", () => {
    const failed: ClaimCheck = {
      outcome: "failed",
      examined: 2,
      reason: "log_incomplete",
    };

    expect(carriedOver(failed, "")).toBe(failed);
  });
});
