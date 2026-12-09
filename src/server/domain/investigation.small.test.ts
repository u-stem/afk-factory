import { describe, expect, test } from "bun:test";

import {
  confirmableRunId,
  INVESTIGATION_REPORT_LIMITS,
  type InvestigationReport,
  type InvestigationReportDraft,
  judgeConfirm,
  toInvestigationReport,
  unstructuredInvestigationReport,
} from "@/server/domain/investigation";

const LIMITS = INVESTIGATION_REPORT_LIMITS;

function draft(
  overrides: Partial<InvestigationReportDraft> = {},
): InvestigationReportDraft {
  return {
    conclusion: "It is the cache.",
    findings: [],
    unverified: [],
    nextSteps: [],
    ...overrides,
  };
}

function length(text: string | undefined): number {
  return Array.from(text ?? "").length;
}

const REPORT: InvestigationReport = {
  conclusion: "It is the cache.",
  findings: [],
  unverified: [],
  nextSteps: [],
  unstructured: false,
};

describe("toInvestigationReport", () => {
  test("keeps the fields of a report that is within the limits", () => {
    const input = draft({
      findings: [{ title: "Cache", body: "Stale.", references: ["a.ts:1"] }],
      unverified: ["Production"],
      nextSteps: ["Flush it"],
    });

    expect(toInvestigationReport(input)).toEqual({
      ...input,
      unstructured: false,
    });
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

describe("unstructuredInvestigationReport", () => {
  test("puts the first text that is not empty into the conclusion", () => {
    expect(
      unstructuredInvestigationReport([undefined, " ", " Plain \n", "x"]),
    ).toEqual({
      conclusion: "Plain",
      findings: [],
      unverified: [],
      nextSteps: [],
      unstructured: true,
    });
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
  prNumber: null,
};

const REPORTED = { kind: "investigation", status: "reported" } as const;

describe("confirmableRunId", () => {
  test("returns the id of the latest run of a reported investigation", () => {
    expect(confirmableRunId({ item: REPORTED, latestRun: RUN })).toBe("run-2");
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
    expect(confirmableRunId({ item, latestRun })).toBeUndefined();
  });
});

describe("judgeConfirm", () => {
  test("accepts the run that the person saw", () => {
    expect(
      judgeConfirm({ item: REPORTED, latestRun: RUN, seenRunId: "run-2" }),
    ).toEqual({ ok: true, runId: "run-2" });
  });

  test("refuses a run that is not the latest one", () => {
    expect(
      judgeConfirm({ item: REPORTED, latestRun: RUN, seenRunId: "run-1" }),
    ).toEqual({ ok: false, reason: "run_changed" });
  });

  test("refuses an item that cannot be confirmed before it compares the runs", () => {
    expect(
      judgeConfirm({
        item: { kind: "investigation", status: "todo" },
        latestRun: RUN,
        seenRunId: "run-1",
      }),
    ).toEqual({ ok: false, reason: "not_confirmable" });
  });
});
