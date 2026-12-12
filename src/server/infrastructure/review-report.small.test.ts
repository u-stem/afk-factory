import { describe, expect, test } from "bun:test";

import type { ReviewReport } from "@/server/domain/pull-request-review";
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
  stopReason: null,
} as const;

const REPORT: ReviewReport = {
  outcome: "reviewed",
  summary: "The change reads the cache twice.",
  findings: [
    {
      path: "src/cache.ts",
      line: 12,
      severity: "major",
      title: "Reads twice",
      body: "The second read can be stale.",
    },
  ],
  unverified: ["The tests were not run"],
  ...FACTS,
  unstructured: false,
  truncated: false,
};

const ANSWER = {
  summary: REPORT.summary,
  findings: REPORT.findings,
  unverified: REPORT.unverified,
};

describe("REVIEW_REPORT_FORMAT", () => {
  test("describes the fields that the agent writes", () => {
    expect(
      Object.keys(JSON.parse(REVIEW_REPORT_FORMAT.jsonSchema).properties),
    ).toEqual(["summary", "findings", "unverified"]);
  });

  test("lets the agent pick one of three severities", () => {
    expect(
      JSON.parse(REVIEW_REPORT_FORMAT.jsonSchema).properties.findings.items
        .properties.severity.enum,
    ).toEqual(["critical", "major", "minor"]);
  });

  test("does not let the agent write the facts of the run", () => {
    expect(REVIEW_REPORT_FORMAT.jsonSchema).not.toContain("headSha");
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

  test.each([
    ["no summary", { findings: [], unverified: [] }],
    [
      "a severity that is not one of the three",
      {
        ...ANSWER,
        findings: [{ ...REPORT.findings[0], severity: "blocker" }],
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
