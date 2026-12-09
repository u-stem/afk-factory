import { describe, expect, test } from "bun:test";

import type { InvestigationReport } from "@/server/domain/investigation";
import {
  INVESTIGATION_REPORT_FORMAT,
  parseStoredReport,
  stringifyReport,
} from "@/server/infrastructure/investigation-report";

const REPORT: InvestigationReport = {
  conclusion: "The cache is stale.",
  findings: [
    { title: "Cache", body: "It never expires.", references: ["a.ts:1"] },
  ],
  unverified: ["Production"],
  nextSteps: ["Add a TTL"],
  unstructured: false,
  truncated: false,
};

describe("INVESTIGATION_REPORT_FORMAT", () => {
  test("describes the four fields of a report to the agent", () => {
    expect(
      Object.keys(
        JSON.parse(INVESTIGATION_REPORT_FORMAT.jsonSchema).properties,
      ),
    ).toEqual(["conclusion", "findings", "unverified", "nextSteps"]);
  });

  test("reads an answer of the right shape", () => {
    const { unstructured: _unstructured, ...answer } = REPORT;

    expect(INVESTIGATION_REPORT_FORMAT.parse(answer)).toEqual(REPORT);
  });

  test("treats the fields that are left out as empty", () => {
    expect(INVESTIGATION_REPORT_FORMAT.parse({ conclusion: "Done" })).toEqual({
      conclusion: "Done",
      findings: [],
      unverified: [],
      nextSteps: [],
      unstructured: false,
      truncated: false,
    });
  });

  test("treats the references that are left out as empty", () => {
    expect(
      INVESTIGATION_REPORT_FORMAT.parse({
        conclusion: "Done",
        findings: [{ title: "t", body: "b" }],
      })?.findings[0]?.references,
    ).toEqual([]);
  });

  test("cuts an answer that is too long instead of refusing it", () => {
    const report = INVESTIGATION_REPORT_FORMAT.parse({
      conclusion: "a".repeat(5000),
    });

    expect(report?.conclusion).toHaveLength(600);
  });

  test.each([
    ["nothing", undefined],
    ["a string", "text"],
    ["a null", null],
    ["a conclusion that is not a string", { conclusion: 1 }],
    ["no conclusion", { findings: [] }],
    ["a conclusion that is empty", { conclusion: "  " }],
    ["findings that are not a list", { conclusion: "a", findings: "x" }],
    ["a finding that is not an object", { conclusion: "a", findings: ["x"] }],
    ["next steps that are not strings", { conclusion: "a", nextSteps: [1] }],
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

  test("reads a report that was stored before the report had the truncated flag as unreadable", () => {
    const { truncated: _truncated, ...old } = REPORT;

    expect(parseStoredReport(JSON.stringify(old))).toEqual({
      kind: "unreadable",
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
