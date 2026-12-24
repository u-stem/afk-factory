import { describe, expect, test } from "bun:test";

import {
  confirmableRunId,
  INVESTIGATION_CONFIDENCES,
  INVESTIGATION_REPORT_LIMITS,
  type InvestigationReport,
  type InvestigationReportDraft,
  judgeConfirm,
  toInvestigationReport,
  unstructuredInvestigationReport,
} from "@/server/domain/investigation";
import type { ReviewReport } from "@/server/domain/pull-request-review";

const LIMITS = INVESTIGATION_REPORT_LIMITS;

describe("INVESTIGATION_CONFIDENCES", () => {
  test("names the three levels of confidence, which the agent is asked to pick from", () => {
    expect([...INVESTIGATION_CONFIDENCES]).toEqual(["high", "medium", "low"]);
  });
});

function draft(
  overrides: Partial<InvestigationReportDraft> = {},
): InvestigationReportDraft {
  return {
    overview: "What the cache does after an order.",
    conclusion: "It is the cache.",
    confidence: "medium",
    confidenceReason: "I read the code but did not run it.",
    findings: [],
    scope: [],
    unverified: [],
    nextSteps: [],
    ...overrides,
  };
}

function length(text: string | undefined): number {
  return Array.from(text ?? "").length;
}

const REPORT: InvestigationReport = {
  overview: "What the cache does after an order.",
  conclusion: "It is the cache.",
  confidence: "medium",
  confidenceReason: "I read the code but did not run it.",
  findings: [],
  scope: [],
  unverified: [],
  nextSteps: [],
  unstructured: false,
  truncated: false,
};

describe("toInvestigationReport", () => {
  test("keeps the fields of a report that is within the limits", () => {
    const input = draft({
      findings: [{ title: "Cache", body: "Stale.", references: ["a.ts:1"] }],
      scope: ["Read src/cache/"],
      unverified: ["Production"],
      nextSteps: ["Flush it"],
    });

    expect(toInvestigationReport(input)).toEqual({
      ...REPORT,
      findings: input.findings,
      scope: input.scope,
      unverified: input.unverified,
      nextSteps: input.nextSteps,
    });
  });

  test("trims the overview and puts it on one line", () => {
    expect(
      toInvestigationReport(draft({ overview: " a\n\n b " }))?.overview,
    ).toBe("a b");
  });

  test.each([
    ["empty", " \n"],
    ["null", null],
    ["missing", undefined],
  ])("keeps the report without an overview (%s)", (_case, overview) => {
    expect(toInvestigationReport(draft({ overview }))?.overview).toBeNull();
  });

  test("cuts the overview at its limit", () => {
    const report = toInvestigationReport(
      draft({ overview: "o".repeat(LIMITS.overview + 5) }),
    );

    expect(length(report?.overview ?? undefined)).toBe(LIMITS.overview);
  });

  test("trims the conclusion", () => {
    expect(
      toInvestigationReport(draft({ conclusion: "  Answer \n" }))?.conclusion,
    ).toBe("Answer");
  });

  test("returns nothing when the conclusion is empty", () => {
    expect(toInvestigationReport(draft({ conclusion: " \n" }))).toBeUndefined();
  });

  test("cuts the conclusion at its limit", () => {
    const report = toInvestigationReport(
      draft({ conclusion: "a".repeat(LIMITS.conclusion + 5) }),
    );

    expect(length(report?.conclusion)).toBe(LIMITS.conclusion);
  });

  test("counts a character outside the basic plane as one", () => {
    const report = toInvestigationReport(
      draft({ conclusion: "😀".repeat(LIMITS.conclusion) }),
    );

    expect(report?.conclusion).toBe("😀".repeat(LIMITS.conclusion));
  });

  test.each([
    ["empty", " \n"],
    ["null", null],
    ["missing", undefined],
  ])(
    "keeps the level of the confidence without a reason (%s)",
    (_case, confidenceReason) => {
      expect(
        toInvestigationReport(draft({ confidence: "medium", confidenceReason }))
          ?.confidence,
      ).toBe("medium");
    },
  );

  test.each([
    ["empty", " \n"],
    ["null", null],
    ["missing", undefined],
  ])("has no reason when the reason is %s", (_case, confidenceReason) => {
    expect(
      toInvestigationReport(draft({ confidenceReason }))?.confidenceReason,
    ).toBeNull();
  });

  test.each([
    ["null", null],
    ["missing", undefined],
  ])("keeps the report without a confidence (%s)", (_case, confidence) => {
    expect(toInvestigationReport(draft({ confidence }))?.confidence).toBeNull();
  });

  test("drops the reason when there is no confidence to give it for", () => {
    expect(
      toInvestigationReport(
        draft({ confidence: null, confidenceReason: "A reason." }),
      )?.confidenceReason,
    ).toBeNull();
  });

  test("keeps a report that has only a conclusion", () => {
    expect(
      toInvestigationReport({
        overview: undefined,
        conclusion: "Answer",
        confidence: undefined,
        confidenceReason: undefined,
        findings: [],
        scope: [],
        unverified: [],
        nextSteps: [],
      }),
    ).toEqual({
      overview: null,
      conclusion: "Answer",
      confidence: null,
      confidenceReason: null,
      findings: [],
      scope: [],
      unverified: [],
      nextSteps: [],
      unstructured: false,
      truncated: false,
    });
  });

  test("keeps the level of the confidence", () => {
    expect(
      toInvestigationReport(draft({ confidence: "low" }))?.confidence,
    ).toBe("low");
  });

  test("puts the reason for the confidence on one line and trims it", () => {
    expect(
      toInvestigationReport(draft({ confidenceReason: " a\n b " }))
        ?.confidenceReason,
    ).toBe("a b");
  });

  test("cuts the reason for the confidence at its limit", () => {
    const report = toInvestigationReport(
      draft({ confidenceReason: "r".repeat(LIMITS.confidenceReason + 1) }),
    );

    expect(length(report?.confidenceReason ?? undefined)).toBe(
      LIMITS.confidenceReason,
    );
  });

  test("limits the number of the items of the scope", () => {
    const report = toInvestigationReport(
      draft({ scope: Array.from({ length: LIMITS.scope + 2 }, () => "a") }),
    );

    expect(report?.scope).toHaveLength(LIMITS.scope);
  });

  test("cuts an item of the scope, puts it on one line and drops an empty one", () => {
    const report = toInvestigationReport(
      draft({ scope: ["a\nb", "z".repeat(LIMITS.scopeItem + 1), " "] }),
    );

    expect([report?.scope[0], length(report?.scope[1])]).toEqual([
      "a b",
      LIMITS.scopeItem,
    ]);
  });

  test("cuts the title of a finding at its limit", () => {
    const report = toInvestigationReport(
      draft({
        findings: [
          {
            title: "t".repeat(LIMITS.findingTitle + 1),
            body: "b",
            references: [],
          },
        ],
      }),
    );

    expect(length(report?.findings[0]?.title)).toBe(LIMITS.findingTitle);
  });

  test("cuts the body of a finding at its limit", () => {
    const report = toInvestigationReport(
      draft({
        findings: [
          {
            title: "t",
            body: "b".repeat(LIMITS.findingBody + 1),
            references: [],
          },
        ],
      }),
    );

    expect(length(report?.findings[0]?.body)).toBe(LIMITS.findingBody);
  });

  test("puts a title on one line", () => {
    const report = toInvestigationReport(
      draft({ findings: [{ title: "a\n b", body: "x", references: [] }] }),
    );

    expect(report?.findings[0]?.title).toBe("a b");
  });

  test("keeps the line breaks of a body", () => {
    const report = toInvestigationReport(
      draft({ findings: [{ title: "t", body: "a\n\nb", references: [] }] }),
    );

    expect(report?.findings[0]?.body).toBe("a\n\nb");
  });

  test("drops the findings beyond the limit", () => {
    const findings = Array.from(
      { length: LIMITS.findings + 3 },
      (_, index) => ({ title: `t${index}`, body: "b", references: [] }),
    );

    expect(toInvestigationReport(draft({ findings }))?.findings).toHaveLength(
      LIMITS.findings,
    );
  });

  test("drops a finding with neither a title nor a body", () => {
    const report = toInvestigationReport(
      draft({
        findings: [
          { title: " ", body: "", references: ["a.ts"] },
          { title: "t", body: "", references: [] },
          { title: "", body: "b", references: [] },
        ],
      }),
    );

    expect(report?.findings.map((finding) => finding.title)).toEqual(["t", ""]);
  });

  test("drops the references beyond the limit", () => {
    const report = toInvestigationReport(
      draft({
        findings: [
          {
            title: "t",
            body: "b",
            references: Array.from(
              { length: LIMITS.references + 3 },
              () => "y",
            ),
          },
        ],
      }),
    );

    expect(report?.findings[0]?.references).toHaveLength(LIMITS.references);
  });

  test("puts a reference on one line, cuts it and drops an empty one", () => {
    const report = toInvestigationReport(
      draft({
        findings: [
          {
            title: "t",
            body: "b",
            references: ["src/a.ts:1\n", " ", "p".repeat(LIMITS.reference + 1)],
          },
        ],
      }),
    );

    expect(
      report?.findings[0]?.references.map((reference) => length(reference)),
    ).toEqual([10, LIMITS.reference]);
  });

  test("limits the number of the items that are not verified", () => {
    const report = toInvestigationReport(
      draft({
        unverified: Array.from({ length: LIMITS.unverified + 2 }, () => "a"),
      }),
    );

    expect(report?.unverified).toHaveLength(LIMITS.unverified);
  });

  test("cuts an item that is not verified, and puts it on one line", () => {
    const report = toInvestigationReport(
      draft({
        unverified: ["a\nb", "z".repeat(LIMITS.unverifiedItem + 1), " "],
      }),
    );

    expect([report?.unverified[0], length(report?.unverified[1])]).toEqual([
      "a b",
      LIMITS.unverifiedItem,
    ]);
  });

  test("limits the number of the next steps", () => {
    const report = toInvestigationReport(
      draft({
        nextSteps: Array.from({ length: LIMITS.nextSteps + 2 }, () => "a"),
      }),
    );

    expect(report?.nextSteps).toHaveLength(LIMITS.nextSteps);
  });

  test("cuts a next step", () => {
    const report = toInvestigationReport(
      draft({ nextSteps: ["z".repeat(LIMITS.nextStep + 1)] }),
    );

    expect(length(report?.nextSteps[0])).toBe(LIMITS.nextStep);
  });

  test("drops the findings that no longer fit in the total limit, and keeps the small items after them", () => {
    const body = "b".repeat(LIMITS.findingBody);
    const findings = Array.from({ length: LIMITS.findings }, (_, index) => ({
      title: `t${index}`,
      body,
      references: [],
    }));

    const report = toInvestigationReport(
      draft({ findings, unverified: ["u"], nextSteps: ["n"] }),
    );

    expect([
      report?.findings.length,
      report?.unverified.length,
      report?.nextSteps.length,
    ]).toEqual([6, 1, 1]);
  });

  test("keeps the overview when long findings fill the total", () => {
    const findings = Array.from({ length: LIMITS.findings }, (_, index) => ({
      title: `t${index}`,
      body: "b".repeat(LIMITS.findingBody),
      references: [],
    }));

    const report = toInvestigationReport(
      draft({ overview: "o".repeat(LIMITS.overview), findings }),
    );

    expect(length(report?.overview ?? undefined)).toBe(LIMITS.overview);
  });

  test("keeps the scope and the reason for the confidence when long findings fill the total", () => {
    const findings = Array.from({ length: LIMITS.findings }, (_, index) => ({
      title: `t${index}`,
      body: "b".repeat(LIMITS.findingBody),
      references: [],
    }));
    const item = "s".repeat(LIMITS.scopeItem);

    const report = toInvestigationReport(
      draft({
        conclusion: "c".repeat(LIMITS.conclusion),
        confidenceReason: "r".repeat(LIMITS.confidenceReason),
        findings,
        scope: Array.from({ length: LIMITS.scope }, () => item),
        unverified: Array.from({ length: LIMITS.unverified }, () => item),
        nextSteps: Array.from({ length: LIMITS.nextSteps }, () => item),
      }),
    );

    expect([
      length(report?.confidenceReason ?? undefined),
      report?.scope.length,
    ]).toEqual([LIMITS.confidenceReason, LIMITS.scope]);
  });

  test("keeps every item that is not verified and every next step when long findings fill the total", () => {
    const findings = Array.from({ length: LIMITS.findings }, (_, index) => ({
      title: `t${index}`,
      body: "b".repeat(LIMITS.findingBody),
      references: [],
    }));
    const item = "u".repeat(LIMITS.unverifiedItem);

    const report = toInvestigationReport(
      draft({
        conclusion: "c".repeat(LIMITS.conclusion),
        findings,
        unverified: Array.from({ length: LIMITS.unverified }, () => item),
        nextSteps: Array.from({ length: LIMITS.nextSteps }, () => item),
      }),
    );

    expect([
      report?.findings.length,
      report?.unverified.length,
      report?.nextSteps.length,
    ]).toEqual([5, LIMITS.unverified, LIMITS.nextSteps]);
  });

  test("drops the findings from the end and never cuts one in the middle", () => {
    const findings = Array.from({ length: LIMITS.findings }, (_, index) => ({
      title: `t${index}`,
      body: "b".repeat(LIMITS.findingBody),
      references: [],
    }));

    const report = toInvestigationReport(draft({ findings }));

    expect(report?.findings.map((finding) => finding.title)).toEqual([
      "t0",
      "t1",
      "t2",
      "t3",
      "t4",
      "t5",
    ]);
  });

  test("does not let a small finding after a dropped one in", () => {
    const report = toInvestigationReport(
      draft({
        findings: [
          {
            title: "big",
            body: "b".repeat(LIMITS.findingBody),
            references: [],
          },
          {
            title: "big",
            body: "b".repeat(LIMITS.findingBody),
            references: [],
          },
          {
            title: "big",
            body: "b".repeat(LIMITS.findingBody),
            references: [],
          },
          {
            title: "big",
            body: "b".repeat(LIMITS.findingBody),
            references: [],
          },
          {
            title: "big",
            body: "b".repeat(LIMITS.findingBody),
            references: [],
          },
          {
            title: "big",
            body: "b".repeat(LIMITS.findingBody),
            references: [],
          },
          {
            title: "big",
            body: "b".repeat(LIMITS.findingBody),
            references: [],
          },
          { title: "small", body: "s", references: [] },
        ],
      }),
    );

    expect(report?.findings.map((finding) => finding.title)).not.toContain(
      "small",
    );
  });

  test("keeps the sections after a small finding", () => {
    const report = toInvestigationReport(
      draft({
        findings: [{ title: "t", body: "b", references: [] }],
        unverified: ["a"],
        nextSteps: ["b"],
      }),
    );

    expect([report?.unverified, report?.nextSteps]).toEqual([["a"], ["b"]]);
  });
});

describe("toInvestigationReport: the full stop at the end of a list item", () => {
  const FIELDS = ["scope", "unverified", "nextSteps"] as const;

  test.each(FIELDS)("strips the trailing 。 of an item of %s", (field) => {
    const report = toInvestigationReport(
      draft({ [field]: ["確かめていません。"] }),
    );

    expect(report?.[field]).toEqual(["確かめていません"]);
  });

  test.each(FIELDS)(
    "strips repeated 。 and the space after it in %s",
    (field) => {
      const report = toInvestigationReport(
        draft({ [field]: ["読んだ。。 。 "] }),
      );

      expect(report?.[field]).toEqual(["読んだ"]);
    },
  );

  test.each(FIELDS)("keeps a 。 inside an item of %s", (field) => {
    const report = toInvestigationReport(
      draft({ [field]: ["一つ目。二つ目。"] }),
    );

    expect(report?.[field]).toEqual(["一つ目。二つ目"]);
  });

  test.each(FIELDS)("keeps a trailing . of an item of %s", (field) => {
    const report = toInvestigationReport(
      draft({ [field]: ["Read src/a.ts."] }),
    );

    expect(report?.[field]).toEqual(["Read src/a.ts."]);
  });

  test.each(FIELDS)("drops an item of %s that was only a 。", (field) => {
    const report = toInvestigationReport(draft({ [field]: ["。", "残る"] }));

    expect(report?.[field]).toEqual(["残る"]);
  });

  test.each(FIELDS)(
    "does not count the stripped 。 of %s as a cut",
    (field) => {
      const report = toInvestigationReport(
        draft({ [field]: ["書いた。", "。"] }),
      );

      expect(report?.truncated).toBe(false);
    },
  );

  test("leaves the 。 at the end of the overview, the conclusion and the reason", () => {
    const report = toInvestigationReport(
      draft({
        overview: "調べました。",
        conclusion: "答えです。",
        confidenceReason: "読みました。",
      }),
    );

    expect([
      report?.overview,
      report?.conclusion,
      report?.confidenceReason,
    ]).toEqual(["調べました。", "答えです。", "読みました。"]);
  });

  test("leaves the 。 at the end of a reference", () => {
    const report = toInvestigationReport(
      draft({
        findings: [{ title: "t", body: "b", references: ["a.ts。"] }],
      }),
    );

    expect(report?.findings[0]?.references).toEqual(["a.ts。"]);
  });
});

describe("toInvestigationReport: control characters", () => {
  const ESC = "\u001b";
  const RLO = "\u202e";

  test("strips an escape sequence from the conclusion", () => {
    expect(
      toInvestigationReport(draft({ conclusion: `ok${ESC}[31mred${ESC}[0m` }))
        ?.conclusion,
    ).toBe("ok[31mred[0m");
  });

  test("strips the control characters of the overview", () => {
    expect(
      toInvestigationReport(draft({ overview: `o${ESC}[0m${RLO}` }))?.overview,
    ).toBe("o[0m");
  });

  test("strips a bidi override from the conclusion", () => {
    expect(
      toInvestigationReport(draft({ conclusion: `a${RLO}b` }))?.conclusion,
    ).toBe("ab");
  });

  test("strips the control characters of a title", () => {
    const report = toInvestigationReport(
      draft({
        findings: [{ title: `t${ESC}[2J${RLO}x`, body: "b", references: [] }],
      }),
    );

    expect(report?.findings[0]?.title).toBe("t[2Jx");
  });

  test("strips the control characters of a body and keeps its line breaks and tabs", () => {
    const report = toInvestigationReport(
      draft({
        findings: [
          {
            title: "t",
            body: `a${ESC}[0m\n\tb${RLO}\r\nc`,
            references: [],
          },
        ],
      }),
    );

    expect(report?.findings[0]?.body).toBe("a[0m\n\tb\nc");
  });

  test("strips the control characters of a reference", () => {
    const report = toInvestigationReport(
      draft({
        findings: [
          { title: "t", body: "b", references: [`a.ts${ESC}]8;;x${RLO}`] },
        ],
      }),
    );

    expect(report?.findings[0]?.references).toEqual(["a.ts]8;;x"]);
  });

  test("strips the control characters of the reason for the confidence", () => {
    expect(
      toInvestigationReport(draft({ confidenceReason: `r${ESC}[0m${RLO}` }))
        ?.confidenceReason,
    ).toBe("r[0m");
  });

  test("strips the control characters of an item of the scope", () => {
    expect(
      toInvestigationReport(draft({ scope: [`s${ESC}[0m${RLO}`] }))?.scope,
    ).toEqual(["s[0m"]);
  });

  test("strips the control characters of an item that is not verified", () => {
    expect(
      toInvestigationReport(draft({ unverified: [`u${ESC}[0m${RLO}`] }))
        ?.unverified,
    ).toEqual(["u[0m"]);
  });

  test("strips the control characters of a next step", () => {
    expect(
      toInvestigationReport(draft({ nextSteps: [`n${ESC}[0m${RLO}`] }))
        ?.nextSteps,
    ).toEqual(["n[0m"]);
  });

  test("strips a zero width character that hides a word", () => {
    expect(
      toInvestigationReport(draft({ conclusion: "a\u200bb\ufeffc" }))
        ?.conclusion,
    ).toBe("abc");
  });

  test("does not mark a report as truncated only because a character was stripped", () => {
    expect(
      toInvestigationReport(draft({ conclusion: `a${RLO}` }))?.truncated,
    ).toBe(false);
  });
});

describe("toInvestigationReport: the truncated flag", () => {
  test("is false for a report that is within the limits", () => {
    expect(toInvestigationReport(draft())?.truncated).toBe(false);
  });

  test("is false when only empty items were left out", () => {
    const report = toInvestigationReport(
      draft({
        findings: [{ title: " ", body: "", references: [" "] }],
        scope: [" "],
        unverified: [" "],
        nextSteps: [""],
      }),
    );

    expect(report?.truncated).toBe(false);
  });

  test("is true when a finding was dropped by the total limit", () => {
    const findings = Array.from({ length: LIMITS.findings }, (_, index) => ({
      title: `t${index}`,
      body: "b".repeat(LIMITS.findingBody),
      references: [],
    }));

    expect(toInvestigationReport(draft({ findings }))?.truncated).toBe(true);
  });

  test("is true when the findings beyond the count limit were dropped", () => {
    const findings = Array.from(
      { length: LIMITS.findings + 1 },
      (_, index) => ({ title: `t${index}`, body: "b", references: [] }),
    );

    expect(toInvestigationReport(draft({ findings }))?.truncated).toBe(true);
  });

  test("is true when the references beyond the count limit were dropped", () => {
    const references = Array.from({ length: LIMITS.references + 1 }, () => "a");

    expect(
      toInvestigationReport(
        draft({ findings: [{ title: "t", body: "b", references }] }),
      )?.truncated,
    ).toBe(true);
  });

  test("is true when the items of the scope beyond the count limit were dropped", () => {
    const scope = Array.from({ length: LIMITS.scope + 1 }, () => "a");

    expect(toInvestigationReport(draft({ scope }))?.truncated).toBe(true);
  });

  test("is true when the reason for the confidence was cut", () => {
    expect(
      toInvestigationReport(
        draft({ confidenceReason: "r".repeat(LIMITS.confidenceReason + 1) }),
      )?.truncated,
    ).toBe(true);
  });

  test("is true when the items that are not verified beyond the count limit were dropped", () => {
    const unverified = Array.from({ length: LIMITS.unverified + 1 }, () => "a");

    expect(toInvestigationReport(draft({ unverified }))?.truncated).toBe(true);
  });

  test("is true when the next steps beyond the count limit were dropped", () => {
    const nextSteps = Array.from({ length: LIMITS.nextSteps + 1 }, () => "a");

    expect(toInvestigationReport(draft({ nextSteps }))?.truncated).toBe(true);
  });

  test("is true when the overview was cut", () => {
    expect(
      toInvestigationReport(
        draft({ overview: "o".repeat(LIMITS.overview + 1) }),
      )?.truncated,
    ).toBe(true);
  });

  test("is true when a field was cut at its own limit", () => {
    expect(
      toInvestigationReport(
        draft({ conclusion: "a".repeat(LIMITS.conclusion + 1) }),
      )?.truncated,
    ).toBe(true);
  });
});

describe("unstructuredInvestigationReport", () => {
  test("puts the first text that is not empty into the conclusion", () => {
    expect(
      unstructuredInvestigationReport([undefined, " ", " Plain \n", "x"]),
    ).toEqual({
      overview: null,
      conclusion: "Plain",
      confidence: null,
      confidenceReason: null,
      findings: [],
      scope: [],
      unverified: [],
      nextSteps: [],
      unstructured: true,
      truncated: false,
    });
  });

  test("strips the control characters of the plain text and keeps its line breaks", () => {
    expect(
      unstructuredInvestigationReport(["a\u001b[0m\n\tb\u202e"])?.conclusion,
    ).toBe("a[0m\n\tb");
  });

  test("marks a text that was cut as truncated", () => {
    expect(
      unstructuredInvestigationReport(["a".repeat(LIMITS.unstructured + 1)])
        ?.truncated,
    ).toBe(true);
  });

  test("does not mark a text that fits as truncated", () => {
    expect(unstructuredInvestigationReport(["short"])?.truncated).toBe(false);
  });

  test("cuts the text at the limit of an unstructured report, not at the limit of a conclusion", () => {
    const report = unstructuredInvestigationReport([
      "a".repeat(LIMITS.unstructured + 1),
    ]);

    expect(length(report?.conclusion)).toBe(LIMITS.unstructured);
  });

  test("returns nothing when every text is empty", () => {
    expect(
      unstructuredInvestigationReport([null, undefined, " "]),
    ).toBeUndefined();
  });

  test("returns nothing for no text", () => {
    expect(unstructuredInvestigationReport([])).toBeUndefined();
  });
});

const RUN = {
  id: "run-2",
  result: "succeeded",
  report: REPORT,
  reviewReport: null,
  prNumber: null,
};

const REVIEW_REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "Looks fine.",
  findings: [],
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: "a".repeat(40),
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

const REVIEW_RUN = { ...RUN, report: null, reviewReport: REVIEW_REPORT };

const REPORTED = { kind: "investigation", status: "reported" } as const;
const REPORTED_REVIEW = { kind: "review", status: "reported" } as const;

describe("confirmableRunId", () => {
  test("returns the id of the latest run of a reported investigation", () => {
    expect(
      confirmableRunId({
        item: REPORTED,
        latestRun: RUN,
        postMergeProblem: null,
      }),
    ).toBe("run-2");
  });

  test("returns the id of the latest run of a reported review", () => {
    expect(
      confirmableRunId({
        item: REPORTED_REVIEW,
        latestRun: REVIEW_RUN,
        postMergeProblem: null,
      }),
    ).toBe("run-2");
  });

  test("returns nothing for a review whose run carries only an investigation report", () => {
    expect(
      confirmableRunId({
        item: REPORTED_REVIEW,
        latestRun: RUN,
        postMergeProblem: null,
      }),
    ).toBeUndefined();
  });

  test("returns nothing for an investigation whose run carries only a review report", () => {
    expect(
      confirmableRunId({
        item: REPORTED,
        latestRun: REVIEW_RUN,
        postMergeProblem: null,
      }),
    ).toBeUndefined();
  });

  test.each([
    [
      "an item that is not an investigation",
      { kind: "feature", status: "reported" },
      RUN,
    ],
    [
      "an item that is not reported",
      { kind: "investigation", status: "done" },
      RUN,
    ],
    ["an item without a run", REPORTED, undefined],
    ["a run that did not succeed", REPORTED, { ...RUN, result: "failed" }],
    ["a run without a report", REPORTED, { ...RUN, report: null }],
    ["a run with a pull request", REPORTED, { ...RUN, prNumber: 3 }],
  ] as const)("returns nothing for %s", (_name, item, latestRun) => {
    expect(
      confirmableRunId({ item, latestRun, postMergeProblem: null }),
    ).toBeUndefined();
  });
});

describe("confirmableRunId for an item that waits for the CI after the merge", () => {
  const WAITING = { kind: "feature", status: "merge_checking" } as const;

  test.each(["ci_failed", "ci_pending"] as const)(
    "returns the id of the latest run when the problem is %s",
    (postMergeProblem) => {
      expect(
        confirmableRunId({ item: WAITING, latestRun: RUN, postMergeProblem }),
      ).toBe("run-2");
    },
  );

  test("returns nothing while the item only waits", () => {
    expect(
      confirmableRunId({
        item: WAITING,
        latestRun: RUN,
        postMergeProblem: null,
      }),
    ).toBeUndefined();
  });

  test("returns nothing for an item without a run", () => {
    expect(
      confirmableRunId({
        item: WAITING,
        latestRun: undefined,
        postMergeProblem: "ci_failed",
      }),
    ).toBeUndefined();
  });

  test("returns nothing for an implementation item that is not waiting for the CI", () => {
    expect(
      confirmableRunId({
        item: { kind: "feature", status: "in_review" },
        latestRun: RUN,
        postMergeProblem: "ci_failed",
      }),
    ).toBeUndefined();
  });
});

describe("judgeConfirm", () => {
  test("accepts the run that the person saw", () => {
    expect(
      judgeConfirm({
        item: REPORTED,
        latestRun: RUN,
        postMergeProblem: null,
        seenRunId: "run-2",
      }),
    ).toEqual({ ok: true, runId: "run-2" });
  });

  test("refuses a run that is not the latest one", () => {
    expect(
      judgeConfirm({
        item: REPORTED,
        latestRun: RUN,
        postMergeProblem: null,
        seenRunId: "run-1",
      }),
    ).toEqual({ ok: false, reason: "run_changed" });
  });

  test("refuses an item that cannot be confirmed before it compares the runs", () => {
    expect(
      judgeConfirm({
        item: { kind: "investigation", status: "todo" },
        latestRun: RUN,
        postMergeProblem: null,
        seenRunId: "run-1",
      }),
    ).toEqual({ ok: false, reason: "not_confirmable" });
  });
});
