import { describe, expect, test } from "bun:test";

import {
  FINDING_LABELS,
  FINDING_VERDICTS,
  type ReviewReport,
  type ReviewReportFacts,
} from "@/server/domain/pull-request-review";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import {
  parseStoredReviewReport,
  REVIEW_REPORT_FORMAT,
  REVIEW_TRIAGE_FORMAT,
  stringifyReviewReport,
} from "@/server/infrastructure/review-report";

const FACTS = {
  headSha: "a".repeat(40),
  mode: "read_only",
  executed: false,
  ranCommand: false,
  stopReason: null,
  ciFailed: false,
  aspects: ["acceptance", "impact"],
} as const;

// 報告に写らない事実を除いたもの。
const { ranCommand: _ranCommand, ...REPORT_FACTS } = FACTS;

const REPORT: ReviewReport = {
  outcome: "reviewed",
  summary: "The change reads the cache twice.",
  findings: [
    {
      path: "src/cache.ts",
      line: 12,
      label: "imo",
      depth: null,
      aspect: "impact",
      title: "Reads twice",
      body: "The second read can be stale.",
      checked: [],
    },
  ],
  unverified: ["The tests were not run"],
  checked: ["The cache tests"],
  ...REPORT_FACTS,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

const ANSWER = {
  summary: REPORT.summary,
  findings: REPORT.findings,
  unverified: REPORT.unverified,
  checked: REPORT.checked,
};

describe("REVIEW_REPORT_FORMAT", () => {
  test("describes the fields that the agent writes", () => {
    expect(
      Object.keys(JSON.parse(REVIEW_REPORT_FORMAT.jsonSchema).properties),
    ).toEqual([
      "summary",
      "findings",
      "unverified",
      "checked",
      "previous",
      "ranPrCode",
    ]);
  });

  test("does not require the verdicts on the previous findings", () => {
    expect(JSON.parse(REVIEW_REPORT_FORMAT.jsonSchema).required).toEqual([
      "summary",
      "findings",
      "unverified",
      "checked",
    ]);
  });

  test.each([
    ["true", true, true],
    ["false", false, false],
    ["a text", "yes", false],
    ["null", null, false],
    ["missing", undefined, false],
  ])(
    "keeps the report when the answer on whether the code was run is %s",
    (_case, ranPrCode, expected) => {
      const ran = { ...FACTS, executed: true, ranCommand: true };

      expect(
        REVIEW_REPORT_FORMAT.parse({ ...ANSWER, ranPrCode }, ran),
      ).toMatchObject({ summary: ANSWER.summary, ranPrCode: expected });
    },
  );

  test("reads an answer that left out what was checked", () => {
    const { checked: _checked, ...rest } = ANSWER;

    expect(REVIEW_REPORT_FORMAT.parse(rest, FACTS)?.checked).toEqual([]);
  });

  test("reads a stored report from before the fields of what was checked and the CI", () => {
    const { checked: _checked, ciFailed: _ciFailed, ...rest } = REPORT;
    const old = {
      ...rest,
      findings: rest.findings.map(({ checked: _own, ...one }) => one),
    };

    expect(parseStoredReviewReport(JSON.stringify(old))).toEqual({
      kind: "report",
      report: {
        ...REPORT,
        checked: [],
        ciFailed: false,
        aspects: ["acceptance", "impact"],
      },
    });
  });

  test("reads back why the review only read", () => {
    const stored = { ...REPORT, readOnlyReason: "fork" } as const;

    expect(parseStoredReviewReport(stringifyReviewReport(stored))).toEqual({
      kind: "report",
      report: stored,
    });
  });

  test("reads a stored report with a reason it does not know as one without a reason", () => {
    expect(
      parseStoredReviewReport(
        JSON.stringify({ ...REPORT, readOnlyReason: "tired" }),
      ),
    ).toMatchObject({ kind: "report", report: { summary: REPORT.summary } });
  });

  test("lets the agent pick one of the verdicts of the domain", () => {
    expect(
      JSON.parse(REVIEW_REPORT_FORMAT.jsonSchema).properties.previous.items
        .properties.verdict.enum,
    ).toEqual([...FINDING_VERDICTS]);
  });

  test("asks for the number of a previous finding as an integer", () => {
    expect(
      JSON.parse(REVIEW_REPORT_FORMAT.jsonSchema).properties.previous.items
        .properties.index.type,
    ).toBe("integer");
  });

  test("lets the agent pick one of the labels of the domain", () => {
    expect(
      JSON.parse(REVIEW_REPORT_FORMAT.jsonSchema).properties.findings.items
        .properties.label.enum,
    ).toEqual([...FINDING_LABELS]);
  });

  test("asks for every field of a finding", () => {
    expect(
      JSON.parse(REVIEW_REPORT_FORMAT.jsonSchema).properties.findings.items
        .required,
    ).toEqual([
      "path",
      "line",
      "label",
      "depth",
      "aspect",
      "title",
      "body",
      "checked",
    ]);
  });

  test.each([
    ["is left out", undefined],
    ["is not a known aspect", "speed"],
  ])(
    "reads a finding whose aspect %s as one without a record",
    (_case, aspect) => {
      const [first] = ANSWER.findings;

      expect(
        REVIEW_REPORT_FORMAT.parse(
          { ...ANSWER, findings: [{ ...first, aspect }] },
          FACTS,
        )?.findings[0]?.aspect,
      ).toBeNull();
    },
  );

  test.each([
    ["is left out", undefined],
    ["is not a known word", "certain"],
  ])(
    "reads a finding whose depth %s as one without a record",
    (_case, depth) => {
      const [first] = ANSWER.findings;

      expect(
        REVIEW_REPORT_FORMAT.parse(
          { ...ANSWER, findings: [{ ...first, label: "must", depth }] },
          FACTS,
        )?.findings[0]?.depth,
      ).toBeNull();
    },
  );

  test("does not put a limit of the length or of the count in the schema", () => {
    expect(REVIEW_REPORT_FORMAT.jsonSchema).not.toMatch(
      /maxLength|minLength|maxItems|minItems|minimum|maximum/,
    );
  });

  test("does not let the agent write the facts of the run", () => {
    expect(REVIEW_REPORT_FORMAT.jsonSchema).not.toContain("headSha");
  });

  test("is satisfied by the answer that the reader reads", () => {
    expect(satisfiesJsonSchema(REVIEW_REPORT_FORMAT.jsonSchema, ANSWER)).toBe(
      true,
    );
  });

  test("asks for more than the reader needs of a finding", () => {
    const { path: _path, ...rest } = REPORT.findings[0] ?? {};

    expect(
      satisfiesJsonSchema(REVIEW_REPORT_FORMAT.jsonSchema, {
        ...ANSWER,
        findings: [rest],
      }),
    ).toBe(false);
  });

  test("reads an answer of the right shape and adds the facts of the run", () => {
    expect(REVIEW_REPORT_FORMAT.parse(ANSWER, FACTS)).toEqual(REPORT);
  });

  test("treats the lists that are left out as empty", () => {
    expect(
      REVIEW_REPORT_FORMAT.parse({ summary: "Nothing to say." }, FACTS),
    ).toMatchObject({ findings: [], unverified: [] });
  });

  test("lets the agent give no path and no line to a finding", () => {
    const properties = JSON.parse(REVIEW_REPORT_FORMAT.jsonSchema).properties
      .findings.items.properties;

    expect([properties.path.type, properties.line.type]).toEqual([
      ["string", "null"],
      ["integer", "null"],
    ]);
  });

  test("reads a finding without a path as a finding of the whole pull request", () => {
    const answer = {
      ...ANSWER,
      findings: [{ ...REPORT.findings[0], path: null, line: null }],
    };

    expect(
      REVIEW_REPORT_FORMAT.parse(answer, FACTS)?.findings[0],
    ).toMatchObject({ path: null, line: null });
  });

  test("reads a finding whose path is left out as a finding of the whole pull request", () => {
    const { path: _path, ...rest } = REPORT.findings[0] ?? {};
    const answer = { ...ANSWER, findings: [rest] };

    expect(
      REVIEW_REPORT_FORMAT.parse(answer, FACTS)?.findings[0]?.path,
    ).toBeNull();
  });

  test("reads a finding without a line as a finding of the whole file", () => {
    const answer = {
      ...ANSWER,
      findings: [{ ...REPORT.findings[0], line: null }],
    };

    expect(
      REVIEW_REPORT_FORMAT.parse(answer, FACTS)?.findings[0]?.line,
    ).toBeNull();
  });

  test("ignores the facts that the agent wrote", () => {
    expect(
      REVIEW_REPORT_FORMAT.parse(
        { ...ANSWER, headSha: "f".repeat(40), mode: "executing" },
        FACTS,
      ),
    ).toMatchObject({ headSha: FACTS.headSha, mode: "read_only" });
  });

  describe("the verdicts on the previous findings", () => {
    const SHOWN = { ...FACTS, previous: { reviewId: "review-1", shown: 3 } };

    const parseVerdicts = (
      previous: unknown,
      facts: ReviewReportFacts = SHOWN,
    ) => REVIEW_REPORT_FORMAT.parse({ ...ANSWER, previous }, facts)?.previous;

    test("reads the verdicts, turning the number into a position from 0", () => {
      expect(
        parseVerdicts([
          { index: 1, verdict: "fixed" },
          { index: 3, verdict: "withdrawn" },
        ]),
      ).toEqual({
        reviewId: "review-1",
        verdicts: [
          { index: 0, verdict: "fixed" },
          { index: 2, verdict: "withdrawn" },
        ],
      });
    });

    test("discards the verdicts when the previous result was not shown", () => {
      expect(
        parseVerdicts([{ index: 1, verdict: "fixed" }], {
          ...FACTS,
          previous: null,
        }),
      ).toBeNull();
    });

    test("discards the verdicts of the findings that were cut off and not shown", () => {
      expect(
        parseVerdicts([
          { index: 3, verdict: "fixed" },
          { index: 4, verdict: "fixed" },
        ])?.verdicts,
      ).toEqual([{ index: 2, verdict: "fixed" }]);
    });

    test("drops both verdicts of a number that was written twice", () => {
      expect(
        parseVerdicts([
          { index: 1, verdict: "fixed" },
          { index: 1, verdict: "not_fixed" },
          { index: 2, verdict: "fixed" },
        ])?.verdicts,
      ).toEqual([{ index: 1, verdict: "fixed" }]);
    });

    test.each([
      ["an unknown verdict", { index: 1, verdict: "done" }],
      ["a number that is a text", { index: "1", verdict: "fixed" }],
      ["no verdict", { index: 1 }],
      ["a text instead of an object", "fixed"],
      ["null", null],
    ])("drops an entry with %s and keeps the others", (_case, bad) => {
      expect(
        parseVerdicts([bad, { index: 2, verdict: "answered" }])?.verdicts,
      ).toEqual([{ index: 1, verdict: "answered" }]);
    });

    test("keeps the report when the verdicts are not a list", () => {
      expect(parseVerdicts("fixed")?.verdicts).toEqual([]);
    });

    test("records an empty list when the agent wrote no verdict", () => {
      expect(
        REVIEW_REPORT_FORMAT.parse(ANSWER, SHOWN)?.previous?.verdicts,
      ).toEqual([]);
    });

    test("does not mark the report cut when entries are dropped", () => {
      expect(
        REVIEW_REPORT_FORMAT.parse(
          { ...ANSWER, previous: [{ index: 9, verdict: "fixed" }, null] },
          SHOWN,
        )?.truncated,
      ).toBe(false);
    });
  });

  test.each([
    ["no summary", { findings: [], unverified: [] }],
    [
      "a label that is not one of the four",
      {
        ...ANSWER,
        findings: [{ ...REPORT.findings[0], label: "blocker" }],
      },
    ],
    ["a text instead of an object", "text"],
    ["null", null],
  ])("rejects an answer with %s", (_case, answer) => {
    expect(REVIEW_REPORT_FORMAT.parse(answer, FACTS)).toBeUndefined();
  });
});

describe("REVIEW_TRIAGE_FORMAT", () => {
  test("describes the fields that the agent writes", () => {
    expect(
      Object.keys(JSON.parse(REVIEW_TRIAGE_FORMAT.jsonSchema).properties),
    ).toEqual(["safeToExecute", "reason"]);
  });

  test("asks for both fields", () => {
    expect(JSON.parse(REVIEW_TRIAGE_FORMAT.jsonSchema).required).toEqual([
      "safeToExecute",
      "reason",
    ]);
  });

  test("reads a decision to run the code", () => {
    expect(
      REVIEW_TRIAGE_FORMAT.parse({
        safeToExecute: true,
        reason: "Only tests.",
      }),
    ).toEqual({ safeToExecute: true, reason: "Only tests." });
  });

  test("reads a decision not to run the code", () => {
    expect(
      REVIEW_TRIAGE_FORMAT.parse({ safeToExecute: false, reason: "A script." }),
    ).toEqual({ safeToExecute: false, reason: "A script." });
  });

  test.each([
    ["a decision that is not a boolean", { safeToExecute: "yes", reason: "x" }],
    ["a decision without a reason", { safeToExecute: true }],
    ["null", null],
  ])("rejects %s", (_case, answer) => {
    expect(REVIEW_TRIAGE_FORMAT.parse(answer)).toBeUndefined();
  });
});

describe("parseStoredReviewReport", () => {
  const withPath = (path: string | null) =>
    JSON.stringify({
      ...REPORT,
      findings: [{ ...REPORT.findings[0], path, line: null }],
    });

  test("reads a stored finding for the whole pull request", () => {
    expect(parseStoredReviewReport(withPath(null))).toMatchObject({
      kind: "report",
      report: { findings: [{ path: null }] },
    });
  });

  test("reads the empty path that an earlier version stored as the whole pull request", () => {
    expect(parseStoredReviewReport(withPath(""))).toMatchObject({
      kind: "report",
      report: { findings: [{ path: null }] },
    });
  });

  test("reads back a report that was stringified", () => {
    expect(parseStoredReviewReport(stringifyReviewReport(REPORT))).toEqual({
      kind: "report",
      report: REPORT,
    });
  });

  test("reads back the verdicts on the previous findings", () => {
    const withVerdicts: ReviewReport = {
      ...REPORT,
      previous: {
        reviewId: "review-1",
        verdicts: [{ index: 0, verdict: "decline_rejected" }],
      },
    };

    expect(
      parseStoredReviewReport(stringifyReviewReport(withVerdicts)),
    ).toEqual({ kind: "report", report: withVerdicts });
  });

  test("reads a report that was stored before the verdicts as one without verdicts", () => {
    const { previous: _previous, ...old } = REPORT;

    expect(parseStoredReviewReport(JSON.stringify(old))).toEqual({
      kind: "report",
      report: REPORT,
    });
  });

  test.each([true, false])(
    "reads back that the code was run as %p",
    (ranPrCode) => {
      const report = { ...REPORT, executed: true, ranPrCode };

      expect(parseStoredReviewReport(stringifyReviewReport(report))).toEqual({
        kind: "report",
        report,
      });
    },
  );

  test("reads a report that was stored before the aspects as one without a record of them", () => {
    const { aspects: _aspects, findings, ...rest } = REPORT;
    const old = {
      ...rest,
      findings: findings.map(({ aspect: _aspect, ...finding }) => finding),
    };

    expect(parseStoredReviewReport(JSON.stringify(old))).toMatchObject({
      report: { aspects: null, findings: [{ aspect: null }] },
    });
  });

  test("reads a report that was stored before the answer on whether the code was run as one without the answer", () => {
    const { ranPrCode: _ranPrCode, ...old } = REPORT;

    expect(
      parseStoredReviewReport(JSON.stringify({ ...old, executed: true })),
    ).toMatchObject({ report: { executed: true, ranPrCode: null } });
  });

  test("tells that the report cannot be read when a stored verdict is not one of the six", () => {
    const wrong = {
      ...REPORT,
      previous: { reviewId: "r", verdicts: [{ index: 0, verdict: "done" }] },
    };

    expect(parseStoredReviewReport(JSON.stringify(wrong))).toEqual({
      kind: "unreadable",
    });
  });

  test("tells that there is no report for a null column", () => {
    expect(parseStoredReviewReport(null)).toEqual({ kind: "none" });
  });

  test("tells that the report cannot be read when the text is not JSON", () => {
    expect(parseStoredReviewReport("{")).toEqual({ kind: "unreadable" });
  });

  test("tells that the report cannot be read when the shape is wrong", () => {
    expect(parseStoredReviewReport(JSON.stringify({ summary: 1 }))).toEqual({
      kind: "unreadable",
    });
  });

  test("reads back a report that is longer than the present limits", () => {
    const long = { ...REPORT, summary: "x".repeat(50_000) };

    expect(parseStoredReviewReport(stringifyReviewReport(long))).toEqual({
      kind: "report",
      report: long,
    });
  });
});
