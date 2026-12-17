import { describe, expect, test } from "bun:test";

import {
  INVESTIGATION_CONFIDENCES,
  type InvestigationConfidence,
  type InvestigationReport,
} from "@/server/domain/investigation";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import {
  INVESTIGATION_REPORT_FORMAT,
  parseStoredReport,
  stringifyReport,
} from "@/server/infrastructure/investigation-report";

const REPORT: InvestigationReport = {
  overview: "What the cache does.",
  conclusion: "The cache is stale.",
  confidence: "high",
  confidenceReason: "I read the code and ran the tests.",
  findings: [
    { title: "Cache", body: "It never expires.", references: ["a.ts:1"] },
  ],
  scope: ["Read src/cache/"],
  unverified: ["Production"],
  nextSteps: ["Add a TTL"],
  unstructured: false,
  truncated: false,
};

const MINIMUM: {
  overview: string;
  conclusion: string;
  confidence: InvestigationConfidence;
  confidenceReason: string;
} = {
  overview: "What was asked.",
  conclusion: "Done",
  confidence: "low",
  confidenceReason: "I only read part of it.",
};

describe("INVESTIGATION_REPORT_FORMAT", () => {
  test("describes the fields of a report to the agent", () => {
    expect(
      Object.keys(
        JSON.parse(INVESTIGATION_REPORT_FORMAT.jsonSchema).properties,
      ),
    ).toEqual([
      "overview",
      "conclusion",
      "confidence",
      "confidenceReason",
      "findings",
      "scope",
      "unverified",
      "nextSteps",
    ]);
  });

  test("lets the agent pick one of the levels of confidence of the domain", () => {
    expect(
      JSON.parse(INVESTIGATION_REPORT_FORMAT.jsonSchema).properties.confidence
        .enum,
    ).toEqual([...INVESTIGATION_CONFIDENCES]);
  });

  test("does not put a limit of the length or of the count in the schema", () => {
    expect(INVESTIGATION_REPORT_FORMAT.jsonSchema).not.toMatch(
      /maxLength|minLength|maxItems|minItems|minimum|maximum/,
    );
  });

  test("asks for every field of a finding", () => {
    expect(
      JSON.parse(INVESTIGATION_REPORT_FORMAT.jsonSchema).properties.findings
        .items.required,
    ).toEqual(["title", "body", "references"]);
  });

  test("is satisfied by the answer that the reader reads", () => {
    const { unstructured: _unstructured, ...answer } = REPORT;

    expect(
      satisfiesJsonSchema(INVESTIGATION_REPORT_FORMAT.jsonSchema, answer),
    ).toBe(true);
  });

  test("asks for more than the reader needs", () => {
    expect(
      satisfiesJsonSchema(INVESTIGATION_REPORT_FORMAT.jsonSchema, {
        conclusion: "Done",
      }),
    ).toBe(false);
  });

  test("reads an answer of the right shape", () => {
    const { unstructured: _unstructured, ...answer } = REPORT;

    expect(INVESTIGATION_REPORT_FORMAT.parse(answer)).toEqual(REPORT);
  });

  test("treats the lists that are left out as empty", () => {
    expect(INVESTIGATION_REPORT_FORMAT.parse(MINIMUM)).toEqual({
      ...MINIMUM,
      findings: [],
      scope: [],
      unverified: [],
      nextSteps: [],
      unstructured: false,
      truncated: false,
    });
  });

  test("treats the references that are left out as empty", () => {
    expect(
      INVESTIGATION_REPORT_FORMAT.parse({
        ...MINIMUM,
        findings: [{ title: "t", body: "b" }],
      })?.findings[0]?.references,
    ).toEqual([]);
  });

  test("still asks the agent for every field, though the reader needs only the conclusion", () => {
    expect(JSON.parse(INVESTIGATION_REPORT_FORMAT.jsonSchema).required).toEqual(
      [
        "overview",
        "conclusion",
        "confidence",
        "confidenceReason",
        "findings",
        "scope",
        "unverified",
        "nextSteps",
      ],
    );
  });

  test.each([
    ["missing", undefined],
    ["null", null],
    ["empty", ""],
    ["blank", "  "],
  ])("reads an answer whose overview is %s", (_case, overview) => {
    expect(
      INVESTIGATION_REPORT_FORMAT.parse({ ...MINIMUM, overview })?.overview,
    ).toBeNull();
  });

  test.each([
    ["missing", undefined],
    ["null", null],
    ["empty", ""],
  ])("reads an answer whose confidence is %s", (_case, confidence) => {
    expect(
      INVESTIGATION_REPORT_FORMAT.parse({ ...MINIMUM, confidence })?.confidence,
    ).toBeNull();
  });

  test.each([
    ["missing", undefined],
    ["null", null],
    ["blank", " "],
  ])("reads an answer whose reason is %s", (_case, confidenceReason) => {
    expect(
      INVESTIGATION_REPORT_FORMAT.parse({ ...MINIMUM, confidenceReason }),
    ).toMatchObject({ confidence: "low", confidenceReason: null });
  });

  test("reads an answer that has only a conclusion", () => {
    expect(INVESTIGATION_REPORT_FORMAT.parse({ conclusion: "Done" })).toEqual({
      overview: null,
      conclusion: "Done",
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

  test("cuts an answer that is too long instead of refusing it", () => {
    const report = INVESTIGATION_REPORT_FORMAT.parse({
      ...MINIMUM,
      conclusion: "a".repeat(5000),
    });

    expect(report?.conclusion).toHaveLength(600);
  });

  test.each([
    ["nothing", undefined],
    ["a string", "text"],
    ["a null", null],
    ["a conclusion that is not a string", { ...MINIMUM, conclusion: 1 }],
    ["no conclusion", { findings: [] }],
    ["a conclusion that is empty", { ...MINIMUM, conclusion: "  " }],
    ["a confidence that is not a level", { ...MINIMUM, confidence: "sure" }],
    ["an overview that is not a string", { ...MINIMUM, overview: 1 }],
    [
      "a reason for the confidence that is not a string",
      { ...MINIMUM, confidenceReason: 1 },
    ],
    ["findings that are not a list", { ...MINIMUM, findings: "x" }],
    ["a finding that is not an object", { ...MINIMUM, findings: ["x"] }],
    ["a scope that is not strings", { ...MINIMUM, scope: [1] }],
    ["next steps that are not strings", { ...MINIMUM, nextSteps: [1] }],
  ])("does not read %s", (_name, answer) => {
    expect(INVESTIGATION_REPORT_FORMAT.parse(answer)).toBeUndefined();
  });
});

describe("parseStoredReport", () => {
  test("reads back what stringifyReport wrote", () => {
    expect(parseStoredReport(stringifyReport(REPORT))).toEqual({
      kind: "report",
      report: REPORT,
    });
  });

  test("reads a missing value as no report", () => {
    expect(parseStoredReport(null)).toEqual({ kind: "none" });
  });

  test("reads a value that is not JSON as unreadable", () => {
    expect(parseStoredReport("{not json")).toEqual({ kind: "unreadable" });
  });

  test("reads a value of the wrong shape as unreadable", () => {
    expect(parseStoredReport('{"conclusion":1}')).toEqual({
      kind: "unreadable",
    });
  });

  test.each(["overview", "confidence", "confidenceReason"])(
    "reads a report that was stored without %s, as having none",
    (field) => {
      const { [field]: _left, ...old } = REPORT;

      expect(parseStoredReport(JSON.stringify(old))).toEqual({
        kind: "report",
        report: { ...REPORT, [field]: null },
      });
    },
  );

  test("reads a report that was stored without the scope as unreadable", () => {
    const { scope: _scope, ...old } = REPORT;

    expect(parseStoredReport(JSON.stringify(old))).toEqual({
      kind: "unreadable",
    });
  });

  test("reads a report without a confidence, as the unstructured one has", () => {
    const plain = {
      ...REPORT,
      overview: null,
      confidence: null,
      confidenceReason: null,
    };

    expect(parseStoredReport(stringifyReport(plain))).toEqual({
      kind: "report",
      report: plain,
    });
  });

  test("keeps a stored report that is longer than the present limits", () => {
    const long = { ...REPORT, conclusion: "a".repeat(5000) };
    const read = parseStoredReport(stringifyReport(long));

    expect(read.kind === "report" ? read.report.conclusion : "").toHaveLength(
      5000,
    );
  });
});
