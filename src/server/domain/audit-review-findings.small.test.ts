import { describe, expect, test } from "bun:test";

import type { PrePrAuditFinding } from "@/server/domain/audit-pre-pr-review";
import {
  AUDIT_REVIEW_FINDING_MAX_LENGTH,
  AUDIT_REVIEW_FINDINGS_FLOOR,
  AUDIT_REVIEW_FINDINGS_MAX,
  AUDIT_REVIEW_FINDINGS_TOTAL_MAX,
  type AuditReviewFinding,
  excerptReviewFindings,
} from "@/server/domain/audit-review-findings";
import { limitedReplyBody } from "@/server/domain/change-request";
import { stopReasonText } from "@/server/domain/pre-pr-review-fix";
import { HANDOFF_REFUSALS } from "@/server/domain/review-handoff";

// 報告を読んだ、PR を作った後のレビューの指摘。
type PullRequestFinding = Extract<
  AuditReviewFinding,
  { review: "pull_request" }
>;

function finding(
  overrides: Partial<PullRequestFinding> = {},
): AuditReviewFinding {
  return {
    review: "pull_request",
    round: 1,
    index: 0,
    label: "must",
    depth: null,

    path: "src/a.ts",
    line: 12,
    title: "Missing null check",
    body: "The value can be null here.",
    handling: { kind: "handed_off", reply: null },
    ...overrides,
  };
}

// 合計の上限は、既定の最大を使う。
function excerpt(
  findings: readonly AuditReviewFinding[],
  totalMax: number = AUDIT_REVIEW_FINDINGS_TOTAL_MAX,
) {
  return excerptReviewFindings(findings, totalMax);
}

function textOf(findings: readonly AuditReviewFinding[]): string {
  return excerpt(findings).text;
}

describe("the limits of the review findings", () => {
  test("lists at most 40 findings", () => {
    expect(AUDIT_REVIEW_FINDINGS_MAX).toBe(40);
  });

  test("keeps one finding within 600 characters", () => {
    expect(AUDIT_REVIEW_FINDING_MAX_LENGTH).toBe(600);
  });

  test("keeps the whole list within a total that fits the description limit", () => {
    expect(AUDIT_REVIEW_FINDINGS_TOTAL_MAX).toBe(5000);
  });
});

describe("excerptReviewFindings", () => {
  test("writes the label, the place and the round on the first line", () => {
    expect(textOf([finding({ round: 2 })]).split("\n")[0]).toBe(
      "[1] must src/a.ts:12 — PR のレビュー（2回目）",
    );
  });

  test("writes the path alone for a finding on a whole file", () => {
    expect(textOf([finding({ line: null })]).split("\n")[0]).toBe(
      "[1] must src/a.ts — PR のレビュー（1回目）",
    );
  });

  test("writes the whole pull request for a finding without a path", () => {
    expect(textOf([finding({ path: null, line: null })]).split("\n")[0]).toBe(
      "[1] must PR 全体 — PR のレビュー（1回目）",
    );
  });

  test("writes the title on one line", () => {
    expect(textOf([finding({ title: "a\nb" })])).toContain("見出し: a?b\n");
  });

  test("indents the body, so that a line of it cannot look like the head of a finding", () => {
    expect(textOf([finding({ body: "x\n[2] must evil" })])).toContain(
      "本文:\n  x\n  [2] must evil",
    );
  });

  test("says that the finding was handed off and that no reply is recorded", () => {
    expect(textOf([finding()])).toContain(
      "扱い: 元のタスクの修正に渡した（修正の実行の返信は、記録にない）",
    );
  });

  test.each([
    ["fix", "直した"],
    ["answer", "答えた"],
    ["decline", "直さないと答えた"],
  ] as const)("writes a %s reply of the fix run", (kind, word) => {
    expect(
      textOf([
        finding({
          handling: { kind: "handed_off", reply: { kind, body: "done it" } },
        }),
      ]),
    ).toContain(
      `扱い: 元のタスクの修正に渡した（修正の実行の返信: ${word}）\n返信:`,
    );
  });

  test("does not say fixed for a reply that was not written, and lists it before a fixed finding", () => {
    const text = textOf([
      finding({
        handling: { kind: "handed_off", reply: { kind: "fix", body: "done" } },
      }),
      finding({
        handling: {
          kind: "handed_off",
          reply: { kind: "fix", body: limitedReplyBody("time_exceeded") },
        },
      }),
    ]);

    expect(text.match(/修正の実行の返信: [^）]+/g)).toEqual([
      "修正の実行の返信: 上限に達して書けなかった",
      "修正の実行の返信: 直した",
    ]);
  });

  test("writes the body of the reply, indented, before the title, so that a long finding does not cut it", () => {
    expect(
      textOf([
        finding({
          handling: {
            kind: "handed_off",
            reply: { kind: "decline", body: "not needed\nsecond" },
          },
        }),
      ]),
    ).toContain("返信:\n  not needed\n  second\n見出し: ");
  });

  test("says that a finding was held for a person when only minor findings came again", () => {
    expect(
      textOf([
        finding({ handling: { kind: "not_handed_off", reason: "minor_only" } }),
      ]),
    ).toContain(
      "扱い: 元のタスクの修正に渡さず、人の確認を待った。理由: 再レビューに must の指摘がなかった",
    );
  });

  test("says why a finding was not handed off", () => {
    expect(
      textOf([
        finding({ handling: { kind: "not_handed_off", reason: "head_moved" } }),
      ]),
    ).toContain(
      "扱い: 元のタスクの修正に渡さなかった。理由: PR の先頭がレビューしたコミットから動いていた",
    );
  });

  test.each(HANDOFF_REFUSALS)("has a sentence for the refusal %s", (reason) => {
    expect(
      textOf([finding({ handling: { kind: "not_handed_off", reason } })]),
    ).toContain("扱い: ");
  });

  test("says that the handling is not recorded", () => {
    expect(textOf([finding({ handling: { kind: "unrecorded" } })])).toContain(
      "扱い: 記録にない（渡すかの判断が記録されていない）",
    );
  });

  test("removes the invisible characters and the hidden HTML of the texts", () => {
    expect(
      textOf([finding({ title: "a\u202eb", body: "x <!-- hide --> y" })]),
    ).not.toMatch(/\u202e|hide/);
  });

  test("says in the entry that an unclosed HTML construct cut the text", () => {
    expect(textOf([finding({ body: "head <!-- never closed" })])).toContain(
      "注: 閉じていない HTML の構文があったので、後ろを除いた",
    );
  });

  test("keeps the head of a long body and marks the cut", () => {
    expect(textOf([finding({ body: "x".repeat(400) })])).toContain(
      `  ${"x".repeat(300)}…`,
    );
  });

  test("keeps the head of a long reply and marks the cut", () => {
    expect(
      textOf([
        finding({
          handling: {
            kind: "handed_off",
            reply: { kind: "fix", body: "y".repeat(400) },
          },
        }),
      ]),
    ).toContain(`  ${"y".repeat(150)}…`);
  });

  test("shows two of the longest findings in the smallest room", () => {
    const longest = [0, 1, 2].map((index) =>
      finding({
        index,
        path: "p".repeat(500),
        title: "t".repeat(500),
        body: "b".repeat(5000),
        handling: {
          kind: "handed_off",
          reply: { kind: "fix", body: "r".repeat(5000) },
        },
      }),
    );

    expect(
      excerptReviewFindings(longest, AUDIT_REVIEW_FINDINGS_FLOOR).shown,
    ).toBe(2);
  });

  test("keeps one finding within its limit", () => {
    expect(
      Array.from(
        textOf([
          finding({
            path: "p".repeat(500),
            title: "t".repeat(500),
            body: "b".repeat(5000),
            handling: {
              kind: "handed_off",
              reply: { kind: "fix", body: "r".repeat(5000) },
            },
          }),
        ]),
      ).length,
    ).toBeLessThanOrEqual(AUDIT_REVIEW_FINDING_MAX_LENGTH + 1);
  });

  test("says that a finding was cut to its limit", () => {
    expect(
      excerpt([
        finding({
          path: "p".repeat(100),
          title: "t".repeat(120),
          body: "b".repeat(300),
          handling: {
            kind: "handed_off",
            reply: { kind: "fix", body: "r".repeat(150) },
          },
        }),
      ]).shortened,
    ).toBe(true);
  });

  test("does not say that a short finding was cut", () => {
    expect(excerpt([finding()]).shortened).toBe(false);
  });

  test("puts the must findings before the others", () => {
    expect(
      textOf([
        finding({ label: "nits", title: "small" }),
        finding({ label: "must", title: "big", index: 1 }),
      ]).split("\n")[0],
    ).toBe("[1] must src/a.ts:12 — PR のレビュー（1回目）");
  });

  test("puts the findings in the order must, nits, imo and q", () => {
    expect(
      textOf(
        (["q", "nits", "imo", "must"] as const).map((label, index) =>
          finding({ label, index }),
        ),
      )
        .split("\n")
        .filter((line) => line.startsWith("["))
        .map((line) => line.split(" ")[1]),
    ).toEqual(["must", "nits", "imo", "q"]);
  });

  test("puts the newer review first among the same label", () => {
    expect(
      textOf([finding({ round: 1 }), finding({ round: 3 })])
        .split("\n")[0]
        ?.includes("PR のレビュー（3回目）"),
    ).toBe(true);
  });

  test("keeps the order of the report among the same label and round", () => {
    expect(
      textOf([
        finding({ index: 1, title: "second" }),
        finding({ index: 0, title: "first" }),
      ]),
    ).toContain("見出し: first");
  });

  test("numbers the findings from 1 in the order of the list", () => {
    expect(
      textOf([finding({ index: 0 }), finding({ index: 1 })])
        .split("\n")
        .filter((line) => line.startsWith("[")),
    ).toEqual([
      "[1] must src/a.ts:12 — PR のレビュー（1回目）",
      "[2] must src/a.ts:12 — PR のレビュー（1回目）",
    ]);
  });

  test("separates the findings with a blank line", () => {
    expect(textOf([finding({ index: 0 }), finding({ index: 1 })])).toContain(
      "\n\n[2] ",
    );
  });

  test("gives an empty text for no findings", () => {
    expect(excerpt([])).toEqual({
      text: "",
      shown: 0,
      omitted: 0,
      shortened: false,
    });
  });

  test("counts the findings that it shows", () => {
    expect(excerpt([finding({ index: 0 }), finding({ index: 1 })]).shown).toBe(
      2,
    );
  });

  test("leaves out the findings after the count limit", () => {
    expect(
      excerpt(
        Array.from({ length: 50 }, (_, index) =>
          finding({ index, title: "t", body: "b", path: null, line: null }),
        ),
      ).omitted,
    ).toBe(10);
  });

  describe("with a total that fits only some findings", () => {
    const longMust = (index: number) =>
      finding({ index, title: "long must", body: "b".repeat(300) });
    const shortNits = finding({
      index: 9,
      label: "nits",
      depth: null,

      title: "short nit",
      body: "n",
      path: null,
      line: null,
    });
    const long = excerpt([longMust(0)]).text.length;
    const short = excerpt([shortNits]).text.length;
    // 長い must 1件と、短い nits 1件がちょうど入る合計。2件目の長い must は入らない。
    const total = long + short + 2;
    const result = excerpt([longMust(0), longMust(1), shortNits], total);

    test("stops at the first finding that does not fit", () => {
      expect(result.shown).toBe(1);
    });

    test("counts the findings after it as left out", () => {
      expect(result.omitted).toBe(2);
    });

    test("does not show a shorter finding after it, to keep the order", () => {
      expect(result.text).not.toContain("short nit");
    });

    test("shows the shorter finding when the longer one before it is gone", () => {
      expect(excerpt([longMust(0), shortNits], total).text).toContain(
        "short nit",
      );
    });

    test("keeps the text within the total", () => {
      expect(result.text.length).toBeLessThanOrEqual(total);
    });
  });

  test("shows as many findings as the total fits", () => {
    const one = excerpt([finding({ body: "b".repeat(300) })]).text.length;

    expect(
      excerpt(
        Array.from({ length: 30 }, (_, index) =>
          finding({ index, body: "b".repeat(300) }),
        ),
        3 * one + 4,
      ).shown,
    ).toBe(3);
  });

  test("leaves out everything when not even one finding fits", () => {
    expect(excerpt([finding()], 10).shown).toBe(0);
  });

  test("marks a long path with an ellipsis", () => {
    expect(textOf([finding({ path: "p".repeat(150), line: 3 })])).toContain(
      `${"p".repeat(100)}…:3`,
    );
  });
});

describe("excerptReviewFindings: the findings of the review before the pull request", () => {
  function prePr(
    overrides: Partial<PrePrAuditFinding> = {},
  ): AuditReviewFinding {
    return {
      review: "pre_pr",
      round: 1,
      rounds: 1,
      index: 0,
      label: "must",
      depth: null,
      aspect: null,
      path: "src/a.ts",
      line: 12,
      title: "Missing null check",
      body: "The value can be null here.",
      handling: { kind: "fixed", reply: "added the check" },
      ...overrides,
    };
  }

  test("names the review before the pull request on the first line", () => {
    expect(textOf([prePr()]).split("\n")[0]).toBe(
      "[1] must src/a.ts:12 — PR 前のレビュー",
    );
  });

  test("numbers the review when there are several", () => {
    expect(textOf([prePr({ round: 2, rounds: 3 })]).split("\n")[0]).toBe(
      "[1] must src/a.ts:12 — PR 前のレビュー（2回目）",
    );
  });

  test("numbers the first of several reviews too", () => {
    expect(textOf([prePr({ round: 1, rounds: 2 })]).split("\n")[0]).toBe(
      "[1] must src/a.ts:12 — PR 前のレビュー（1回目）",
    );
  });

  test("calls a finding without a path the whole change, as there is no pull request yet", () => {
    expect(
      textOf([prePr({ path: null, line: null })]).split("\n")[0],
    ).toStartWith("[1] must 変更全体 — ");
  });

  test("says that a finding was fixed before the pull request", () => {
    expect(textOf([prePr()])).toContain(
      "扱い: PR を作る前に直した\nエージェントの理由:\n",
    );
  });

  test("says that a finding was declined before the pull request", () => {
    expect(
      textOf([prePr({ handling: { kind: "declined", reply: "r" } })]),
    ).toContain("扱い: PR を作る前に、直さないと決めた\n");
  });

  test("says that a guess was left as a concern before the pull request, with the reason", () => {
    const text = textOf([
      prePr({
        label: "must",
        depth: "guessed",
        aspect: null,
        handling: { kind: "unconfirmed", reply: "Could not start it" },
      }),
    ]);

    expect(text).toMatch(
      /\] must\(推測\) [^]*未確認の懸念として残した[^]*Could not start it/,
    );
  });

  test("says that a finding was answered before the pull request", () => {
    expect(
      textOf([prePr({ handling: { kind: "answered", reply: "r" } })]),
    ).toContain("扱い: PR を作る前に、質問に答えた\n");
  });

  test("writes the reason of the agent, indented, before the title, so that a long finding does not cut it", () => {
    expect(
      textOf([
        prePr({ handling: { kind: "declined", reply: "not a bug\nsecond" } }),
      ]),
    ).toContain(
      "エージェントの理由:\n  not a bug\n  second\n見出し: Missing null check\n",
    );
  });

  test("keeps the head of a long reason and marks the cut", () => {
    expect(
      textOf([prePr({ handling: { kind: "fixed", reply: "y".repeat(400) } })]),
    ).toContain(`  ${"y".repeat(150)}…`);
  });

  test.each(["budget_cap", "verification_failed", "no_answer"] as const)(
    "says why a finding was not fixed, from the stop reason %s",
    (reason) => {
      expect(
        textOf([prePr({ handling: { kind: "unfixed", reason } })]),
      ).toContain(`扱い: 直していない（理由: ${stopReasonText(reason)}）\n`);
    },
  );

  test("says that no reason is recorded for a finding that was not fixed", () => {
    expect(
      textOf([prePr({ handling: { kind: "unfixed", reason: null } })]),
    ).toContain("扱い: 直していない（理由は、記録にない）\n");
  });

  test("writes no reason block for a finding that was not fixed", () => {
    expect(
      textOf([prePr({ handling: { kind: "unfixed", reason: "budget_cap" } })]),
    ).not.toContain("エージェントの理由:");
  });

  test("says that there is no fix record", () => {
    expect(textOf([prePr({ handling: { kind: "no_fix_record" } })])).toContain(
      "扱い: 直しの記録がない\n",
    );
  });

  test("says that the fix did not finish", () => {
    expect(textOf([prePr({ handling: { kind: "fix_unfinished" } })])).toContain(
      "扱い: 直しを始めた記録だけがあり、終えた記録がない\n",
    );
  });

  test("says that the fix record could not be read, and not that a decision was made", () => {
    expect(textOf([prePr({ handling: { kind: "fix_unreadable" } })])).toContain(
      "扱い: 直しの記録を読み戻せなかった（この指摘の扱いは分からない）\n",
    );
  });

  test("removes the hidden HTML of the reason", () => {
    expect(
      textOf([
        prePr({ handling: { kind: "fixed", reply: "ok <!-- hide --> done" } }),
      ]),
    ).not.toContain("hide");
  });

  test("says in the entry that an unclosed HTML construct of the reason cut the text", () => {
    expect(
      textOf([
        prePr({ handling: { kind: "fixed", reply: "ok <!-- never closed" } }),
      ]),
    ).toContain("注: 閉じていない HTML の構文があったので、後ろを除いた");
  });

  test("puts a finding of the review before the pull request after one of the pull request with the same label", () => {
    expect(
      textOf([prePr({ title: "early" }), finding({ title: "late" })]).split(
        "\n",
      )[0],
    ).toContain("PR のレビュー");
  });

  test("puts a heavier finding of the review before the pull request first", () => {
    expect(
      textOf([
        finding({ label: "imo" }),
        prePr({ label: "must", handling: { kind: "no_fix_record" } }),
      ]).split("\n")[0],
    ).toContain("PR 前のレビュー");
  });

  test("puts a finding that was fixed after a lighter one that was not", () => {
    expect(
      textOf([
        prePr({ label: "must" }),
        prePr({ label: "nits", handling: { kind: "declined", reply: "r" } }),
      ]).split("\n")[0],
    ).toStartWith("[1] nits ");
  });

  test("puts a finding that the fix run fixed after one without a record", () => {
    expect(
      textOf([
        finding({
          handling: { kind: "handed_off", reply: { kind: "fix", body: "r" } },
        }),
        prePr({ label: "imo", handling: { kind: "no_fix_record" } }),
      ]).split("\n")[0],
    ).toStartWith("[1] imo ");
  });

  test("puts a finding that the fix run declined before one that was fixed", () => {
    expect(
      textOf([
        prePr({ label: "must" }),
        finding({
          label: "imo",
          handling: {
            kind: "handed_off",
            reply: { kind: "decline", body: "r" },
          },
        }),
      ]).split("\n")[0],
    ).toStartWith("[1] imo ");
  });

  test("keeps a finding that was not fixed when the fixed ones alone fill the total", () => {
    expect(
      textOf([
        ...Array.from({ length: 20 }, (_, index) =>
          prePr({ index, body: "b".repeat(300) }),
        ),
        prePr({
          label: "nits",
          depth: null,
          aspect: null,
          title: "left alone",
          handling: { kind: "declined", reply: "r" },
        }),
      ]),
    ).toContain("left alone");
  });

  test("puts the newer of two reviews before the pull request first", () => {
    expect(
      textOf([
        prePr({ round: 1, rounds: 2 }),
        prePr({ round: 2, rounds: 2 }),
      ]).split("\n")[0],
    ).toContain("（2回目）");
  });

  test("keeps one finding within its limit", () => {
    expect(
      Array.from(
        textOf([
          prePr({
            path: "p".repeat(500),
            title: "t".repeat(500),
            body: "b".repeat(5000),
            handling: { kind: "fixed", reply: "r".repeat(5000) },
          }),
        ]),
      ).length,
    ).toBeLessThanOrEqual(AUDIT_REVIEW_FINDING_MAX_LENGTH + 1);
  });
});
