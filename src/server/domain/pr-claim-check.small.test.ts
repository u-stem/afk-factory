import { describe, expect, test } from "bun:test";

import {
  carriedOver,
  type Claim,
  type ClaimCheck,
  claimCheckSection,
  claimsOf,
  hasContradiction,
  isNothingToCheck,
  type JudgeClaim,
  judgedClaims,
  mergedClaims,
  notChecked,
  NOTHING_TO_CHECK,
} from "@/server/domain/pr-claim-check";

function claim(quote: string): Claim {
  return { quote, verdict: "unsupported", source: "rule" };
}

function judged(
  quote: string,
  verdict: "contradicted" | "unsupported" = "contradicted",
  reason = "記録と食い違う",
): JudgeClaim {
  return { quote, verdict, source: "judge", reason };
}

function found(...quotes: string[]): ClaimCheck {
  return {
    outcome: "complete",
    examined: quotes.length + 2,
    claims: quotes.map(claim),
  };
}

describe("claimCheckSection", () => {
  test("writes nothing when the body was empty", () => {
    expect(claimCheckSection(NOTHING_TO_CHECK, false)).toEqual([]);
  });

  test("writes the commands that no record backs, each with the reason", () => {
    expect(claimCheckSection(found("bun run e2e", "bun x y"), false)).toEqual([
      "#### 本文の主張の確かめ",
      "- 記録で裏づけられない: `bun run e2e` — 検証の設定にも作業ログにもない\n- 記録で裏づけられない: `bun x y` — 検証の設定にも作業ログにもない",
    ]);
  });

  test("writes that no claim disagrees with the record when both checks were made", () => {
    expect(
      claimCheckSection(
        { outcome: "complete", examined: 4, claims: [] },
        false,
      ),
    ).toEqual([
      "#### 本文の主張の確かめ",
      "- 記録と合わない主張は見つかっていません",
    ]);
  });

  test("writes a claim of the judge with its reason in code spans", () => {
    expect(
      claimCheckSection(
        {
          outcome: "complete",
          examined: 0,
          claims: [
            judged(
              "すべてのテストが通った",
              "contradicted",
              "bun test の最後の結果は失敗",
            ),
          ],
        },
        false,
      )[1],
    ).toBe(
      "- 記録と合わない: `すべてのテストが通った` — `bun test の最後の結果は失敗`",
    );
  });

  test("writes the claim that the record contradicts before the one that it does not back", () => {
    expect(
      claimCheckSection(
        {
          outcome: "complete",
          examined: 0,
          claims: [judged("a は通った"), claim("bun run e2e")],
        },
        false,
      )[1],
    ).toStartWith("- 記録と合わない:");
  });

  test("keeps the order of the claims that it was given", () => {
    expect(
      claimCheckSection(
        {
          outcome: "complete",
          examined: 0,
          claims: [claim("bun run e2e"), judged("a は通った")],
        },
        false,
      )[1],
    ).toStartWith("- 記録で裏づけられない:");
  });

  test("writes the number of the commands when the judge was not made and none is unbacked", () => {
    expect(
      claimCheckSection(
        {
          outcome: "commands_only",
          examined: 4,
          claims: [],
          reason: "time_cap",
        },
        false,
      ),
    ).toEqual([
      "#### 本文の主張の確かめ",
      "- 本文のコマンド4件のうち、記録で裏づけられないものは見つかっていません\n- 主張の確かめは行っていません（判定の時間の上限に達したため）。確かめたのは、本文のコマンドだけです",
    ]);
  });

  test("writes the unbacked commands, then that only the commands were checked", () => {
    expect(
      claimCheckSection(
        {
          outcome: "commands_only",
          examined: 4,
          claims: [claim("bun run e2e")],
          reason: "budget_cap",
        },
        false,
      )[1],
    ).toBe(
      "- 記録で裏づけられない: `bun run e2e` — 検証の設定にも作業ログにもない\n- 主張の確かめは行っていません（判定の金額の上限に達したため）。確かめたのは、本文のコマンドだけです",
    );
  });

  test("writes only that the check was not made when no command was found and the judge was not made", () => {
    expect(
      claimCheckSection(
        {
          outcome: "commands_only",
          examined: 0,
          claims: [],
          reason: "usage_limited",
        },
        false,
      )[1],
    ).toBe("- 行っていません（利用の上限に達したため）");
  });

  test("writes that the commands were not checked when only the judge was made", () => {
    expect(
      claimCheckSection(
        {
          outcome: "judge_only",
          examined: 3,
          claims: [judged("a は通った")],
          reason: "log_incomplete",
        },
        false,
      )[1],
    ).toBe(
      "- 記録と合わない: `a は通った` — `記録と食い違う`\n- 本文のコマンドの確かめは行っていません（作業ログが不完全なため）",
    );
  });

  test("writes that the judge found nothing when only the judge was made", () => {
    expect(
      claimCheckSection(
        {
          outcome: "judge_only",
          examined: 3,
          claims: [],
          reason: "error",
        },
        false,
      )[1],
    ).toBe(
      "- 主張の確かめでは、記録と合わない主張は見つかっていません\n- 本文のコマンドの確かめは行っていません（確かめの途中で失敗したため）",
    );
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
    ["empty_body", "本文が空のため"],
    ["budget_cap", "判定の金額の上限に達したため"],
    ["time_cap", "判定の時間の上限に達したため"],
    ["run_budget", "1回の実行の金額の上限に達したため"],
    ["run_time", "1回の実行の時間の上限に達したため"],
    ["run_limit", "実行の金額か時間の上限に達したため"],
    ["usage_limited", "利用の上限に達したため"],
    ["agent_error", "エージェントの起動が失敗したため"],
    ["no_answer", "読める答えが得られなかったため"],
    ["leak", "答えに、書けない文があったため"],
  ] as const)("writes why the check was not made (%s)", (reason, label) => {
    expect(
      claimCheckSection({ outcome: "failed", examined: 2, reason }, false),
    ).toEqual(["#### 本文の主張の確かめ", `- 行っていません（${label}）`]);
  });

  test("tells that the result is the one of the last push", () => {
    expect(claimCheckSection(found("bun run e2e"), true)).toEqual([
      "#### 本文の主張の確かめ",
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

  test("keeps a mention, a closing word and HTML of a reason in a code span", () => {
    const check: ClaimCheck = {
      outcome: "complete",
      examined: 0,
      claims: [judged("x を直した", "contradicted", "@org/team Fixes #12 <b>")],
    };

    expect(claimCheckSection(check, false)[1]).toContain(
      "`@org/team Fixes #12 ＜b＞`",
    );
  });

  test("does not write the angle brackets of a reason", () => {
    const check: ClaimCheck = {
      outcome: "complete",
      examined: 0,
      claims: [judged("x を直した", "contradicted", "</details> <b>")],
    };

    expect(claimCheckSection(check, false)[1]).not.toMatch(/[<>]/);
  });

  test("cuts a command that is longer than the limit", () => {
    expect(
      claimCheckSection(found(`bun ${"a".repeat(300)}`), false)[1],
    ).toContain(`${"a".repeat(195)}…\``);
  });

  test("cuts a reason that is longer than the limit", () => {
    const check: ClaimCheck = {
      outcome: "complete",
      examined: 0,
      claims: [judged("x を直した", "contradicted", "あ".repeat(300))],
    };

    expect(claimCheckSection(check, false)[1]).toContain(
      `\`${"あ".repeat(200)}…\``,
    );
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

  test("shares the limit of the lines between the claims of the rule and the judge", () => {
    const check: ClaimCheck = {
      outcome: "complete",
      examined: 0,
      claims: [
        ...Array.from({ length: 6 }, (_, n) => claim(`bun run a${n}`)),
        ...Array.from({ length: 6 }, (_, n) => judged(`x${n} を直した`)),
      ],
    };

    expect(claimCheckSection(check, false)[1]?.split("\n").at(-1)).toBe(
      "- ほか2件",
    );
  });

  test("writes the reason of a rule as the fixed sentence", () => {
    const stored: Claim = { ...claim("bun run e2e") };

    expect(
      claimCheckSection(
        { outcome: "complete", examined: 1, claims: [stored] },
        false,
      ).join("\n"),
    ).toContain("検証の設定にも作業ログにもない");
  });
});

describe("isNothingToCheck", () => {
  test("is true for the result of an empty body", () => {
    expect(isNothingToCheck(NOTHING_TO_CHECK)).toBe(true);
  });

  test("is false for a check that was made", () => {
    expect(isNothingToCheck(found())).toBe(false);
  });
});

describe("claimsOf", () => {
  test("gives the claims of a check that was made", () => {
    expect(claimsOf(found("bun run e2e"))).toEqual([claim("bun run e2e")]);
  });

  test("gives no claim for a check that was not made", () => {
    expect(
      claimsOf({ outcome: "failed", examined: 2, reason: "error" }),
    ).toEqual([]);
  });
});

describe("hasContradiction", () => {
  test("is true when a claim is contradicted by the record", () => {
    expect(
      hasContradiction({
        outcome: "complete",
        examined: 0,
        claims: [claim("bun run e2e"), judged("x")],
      }),
    ).toBe(true);
  });

  test("is false when the record only does not back the claims", () => {
    expect(hasContradiction(found("bun run e2e"))).toBe(false);
  });

  test("is false for a check that was not made", () => {
    expect(
      hasContradiction({ outcome: "failed", examined: 2, reason: "error" }),
    ).toBe(false);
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
      outcome: "complete",
      examined: 3,
      claims: [],
    });
  });

  test("keeps the claims that remain and drops the others", () => {
    expect(
      carriedOver(found("bun run a", "bun run b"), "`bun run b` だけ"),
    ).toEqual({
      outcome: "complete",
      examined: 4,
      claims: [claim("bun run b")],
    });
  });

  test("compares the quote and the body with the white space squeezed", () => {
    expect(
      carriedOver(found("bun   test  a"), "`bun test\n a` を流した"),
    ).toEqual(found("bun   test  a"));
  });

  test("keeps the reason of the check that was not made in full for the commands", () => {
    const check: ClaimCheck = {
      outcome: "commands_only",
      examined: 2,
      claims: [claim("bun run e2e")],
      reason: "time_cap",
    };

    expect(carriedOver(check, "")).toEqual({ ...check, claims: [] });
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

describe("judgedClaims", () => {
  const body = "全部のテストが通った。\n\n`bun run e2e` も流した。";

  test("keeps a claim whose quote is in the body word for word", () => {
    expect(
      judgedClaims(
        [
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            reason: "x",
          },
        ],
        body,
      ),
    ).toEqual([judged("全部のテストが通った", "contradicted", "x")]);
  });

  test("drops a claim whose quote is not in the body", () => {
    expect(
      judgedClaims(
        [
          {
            quote: "全部のテストを直した",
            verdict: "contradicted",
            reason: "x",
          },
        ],
        body,
      ),
    ).toEqual([]);
  });

  test("compares the quote with the body with the white space squeezed", () => {
    expect(
      judgedClaims(
        [
          {
            quote: "テストが通った。 `bun run e2e`",
            verdict: "unsupported",
            reason: "x",
          },
        ],
        body,
      ),
    ).toHaveLength(1);
  });

  test("drops a claim whose quote is empty", () => {
    expect(
      judgedClaims(
        [{ quote: "  ", verdict: "contradicted", reason: "x" }],
        body,
      ),
    ).toEqual([]);
  });

  test("drops a claim whose reason is empty after the cleaning", () => {
    expect(
      judgedClaims(
        [
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            reason: "\u200B \n",
          },
        ],
        body,
      ),
    ).toEqual([]);
  });

  test("takes the invisible characters and the line breaks out of the reason", () => {
    expect(
      judgedClaims(
        [
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            reason: "a\u202Eb\n\nc",
          },
        ],
        body,
      )[0],
    ).toEqual(judged("全部のテストが通った", "contradicted", "ab c"));
  });

  test("drops a quote of one character, which any body holds", () => {
    expect(
      judgedClaims(
        [{ quote: "e", verdict: "contradicted", reason: "x" }],
        "bun run e2e を流した",
      ),
    ).toEqual([]);
  });

  test("drops a quote of seven characters", () => {
    expect(
      judgedClaims(
        [{ quote: "bun run", verdict: "contradicted", reason: "x" }],
        "bun run e2e を流した",
      ),
    ).toEqual([]);
  });

  test("keeps a quote of eight characters", () => {
    expect(
      judgedClaims(
        [{ quote: "bun run2", verdict: "contradicted", reason: "x" }],
        "bun run2 e2e を流した",
      ),
    ).toHaveLength(1);
  });

  test("keeps the claim that the record contradicts when the same quote came twice", () => {
    expect(
      judgedClaims(
        [
          {
            quote: "全部のテストが通った",
            verdict: "unsupported",
            reason: "x",
          },
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            reason: "y",
          },
        ],
        body,
      ),
    ).toEqual([judged("全部のテストが通った", "contradicted", "y")]);
  });

  test("keeps the first claim when the same quote came twice with the same mark", () => {
    expect(
      judgedClaims(
        [
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            reason: "x",
          },
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            reason: "y",
          },
        ],
        body,
      ),
    ).toEqual([judged("全部のテストが通った", "contradicted", "x")]);
  });
});

describe("mergedClaims", () => {
  test("keeps the claim of the rule when the quote of the judge is only a part of it", () => {
    expect(mergedClaims([claim("bun run e2e")], [judged("run e2e")])).toEqual([
      judged("run e2e"),
      claim("bun run e2e"),
    ]);
  });

  test("keeps the claim of the rule when a judge that does not back the claim quotes only a part of it", () => {
    expect(
      mergedClaims([claim("bun run e2e")], [judged("run e2e", "unsupported")]),
    ).toEqual([claim("bun run e2e"), judged("run e2e", "unsupported")]);
  });

  test("keeps the claim of the rule when the judge says the same command is not backed", () => {
    expect(
      mergedClaims(
        [claim("bun run e2e")],
        [judged("`bun run e2e` も流した", "unsupported")],
      ),
    ).toEqual([claim("bun run e2e")]);
  });

  test("keeps the claim of the judge when it says that the record contradicts the command", () => {
    expect(
      mergedClaims(
        [claim("bun run e2e")],
        [judged("`bun run e2e` も流した", "contradicted")],
      ),
    ).toEqual([judged("`bun run e2e` も流した", "contradicted")]);
  });

  test("keeps both claims when the quotes do not overlap", () => {
    expect(
      mergedClaims([claim("bun run e2e")], [judged("a は通った")]),
    ).toEqual([judged("a は通った"), claim("bun run e2e")]);
  });

  test("puts the claims that the record contradicts first", () => {
    expect(
      mergedClaims(
        [claim("bun run e2e")],
        [judged("b は通った", "unsupported"), judged("a は通った")],
      ).map((one) => one.quote),
    ).toEqual(["a は通った", "bun run e2e", "b は通った"]);
  });

  test("keeps the claims of the judge that overlap no command", () => {
    expect(mergedClaims([], [judged("a は通った")])).toEqual([
      judged("a は通った"),
    ]);
  });

  test("takes a quote that holds the command as overlapping", () => {
    expect(
      mergedClaims(
        [claim("bun   run e2e")],
        [judged("`bun run\n e2e` も流した", "unsupported")],
      ),
    ).toEqual([claim("bun   run e2e")]);
  });
});
