import { describe, expect, test } from "bun:test";

import type { CommitLeakFinding } from "@/server/domain/leak-findings";
import {
  LEAKS_FOUND_EXIT_CODE,
  scanOutcome,
  textOutcome,
} from "@/server/infrastructure/betterleaks/betterleaks-outcome";

const COMMIT = "a".repeat(40);
const FINGERPRINT = "e".repeat(64);
// Betterleaks の報告の1件。使わない欄も、本物と同じ名前で置く。
const ENTRY = {
  rule_id: "github-pat",
  confidence: "high",
  match: { full: "x", value: "x", fingerprint: FINGERPRINT },
  attributes: { resource: "git.patch", "git.sha": COMMIT },
  location: { path: "src/config.ts", start_line: 2, end_line: 2 },
};
const FINDING: CommitLeakFinding = {
  kind: "file",
  rule: "github-pat",
  file: "src/config.ts",
  line: 2,
  commit: COMMIT,
  fingerprint: FINGERPRINT,
};

function reportOf(findings: readonly unknown[], state = "complete"): string {
  return JSON.stringify({ schema_version: "1", findings, scan: { state } });
}

const EMPTY = reportOf([]);
const REPORT = reportOf([ENTRY]);

describe("scanOutcome", () => {
  test("reports a clean scan", () => {
    expect(scanOutcome(0, EMPTY, "")).toEqual({ kind: "clean" });
  });

  test("keeps only the rule, place, commit and fingerprint of each finding", () => {
    expect(scanOutcome(LEAKS_FOUND_EXIT_CODE, REPORT, "")).toEqual({
      kind: "found",
      findings: [FINDING],
    });
  });

  test("lists findings by file and line whatever order they were reported in", () => {
    const at = (path: string, line: number) => ({
      ...ENTRY,
      location: { path, start_line: line },
    });
    const result = scanOutcome(
      LEAKS_FOUND_EXIT_CODE,
      reportOf([at("b.ts", 1), at("a.ts", 9), at("a.ts", 2)]),
      "WRN leaks found: 3",
    );

    expect(
      result.kind === "found"
        ? result.findings.map((f) =>
            f.kind === "file" ? [f.file, f.line] : [],
          )
        : [],
    ).toEqual([
      ["a.ts", 2],
      ["a.ts", 9],
      ["b.ts", 1],
    ]);
  });

  test("reports a finding without a value with no line and no fingerprint", () => {
    const result = scanOutcome(
      LEAKS_FOUND_EXIT_CODE,
      reportOf([
        {
          rule_id: "pkcs12-file",
          match: {},
          attributes: ENTRY.attributes,
          location: { path: "certs/prod.p12" },
        },
      ]),
      "",
    );

    expect(result).toEqual({
      kind: "found",
      findings: [
        {
          ...FINDING,
          rule: "pkcs12-file",
          file: "certs/prod.p12",
          line: null,
          fingerprint: null,
        },
      ],
    });
  });

  test("treats findings in the report as found even with exit code 0", () => {
    expect(scanOutcome(0, REPORT, "").kind).toBe("found");
  });

  test.each([
    ["leaks reported with an empty report", LEAKS_FOUND_EXIT_CODE, EMPTY, ""],
    ["leaks reported without a report", LEAKS_FOUND_EXIT_CODE, "", ""],
    ["no report", 0, "", ""],
    ["a broken report", 0, "not json", ""],
    ["a report of another shape", 0, "[]", ""],
    ["an unfinished scan", 0, reportOf([], "incomplete"), ""],
    [
      "an unfinished scan with findings",
      2,
      reportOf([ENTRY], "incomplete"),
      "",
    ],
    ["an error exit code", 1, EMPTY, ""],
    ["an error exit code with findings", 1, REPORT, ""],
    [
      "a warning on stderr after exit code 0",
      0,
      EMPTY,
      "WRN skipped a large blob",
    ],
  ])("fails the scan (%s)", (_case, exitCode, report, stderr) => {
    expect(scanOutcome(exitCode, report, stderr).kind).toBe("failed");
  });

  test("names the exit code and the end of stderr in the detail", () => {
    expect(scanOutcome(1, EMPTY, "ERR bad config\n")).toEqual({
      kind: "failed",
      detail: "betterleaks exited with code 1\n\nERR bad config",
    });
  });

  test("says the report could not be read when stderr is empty", () => {
    expect(scanOutcome(LEAKS_FOUND_EXIT_CODE, EMPTY, "")).toEqual({
      kind: "failed",
      detail: `betterleaks exited with code ${LEAKS_FOUND_EXIT_CODE} without a readable report`,
    });
  });

  test("keeps only the end of a long stderr", () => {
    const outcome = scanOutcome(1, "", `${"x".repeat(5000)}END`);

    expect(outcome).toEqual({
      kind: "failed",
      detail: `betterleaks exited with code 1 without a readable report\n\n${"x".repeat(1997)}END`,
    });
  });
});

describe("textOutcome", () => {
  // 入力の最後の行の番号。
  const LAST = 9;
  // 入力のファイルを `betterleaks fs` で走査した報告の1件。コミットはない。
  const entry = (rule: string, line: number) => ({
    rule_id: rule,
    match: { full: "x", value: "x", fingerprint: FINGERPRINT },
    attributes: { resource: "fs.content" },
    location: { path: "/tmp/afk-leak-scan-x/batch-0.txt", start_line: line },
  });
  const canary = (line: number) => entry("afk-factory-canary", line);
  const skipped = {
    kind: "failed",
    detail: "betterleaks skipped part of the text to scan",
  } as const;

  test("keeps only the rule and line of each real finding", () => {
    const report = reportOf([canary(1), entry("github-pat", 3), canary(LAST)]);

    expect(textOutcome(LEAKS_FOUND_EXIT_CODE, report, "", LAST)).toEqual({
      kind: "found",
      findings: [{ rule: "github-pat", line: 3 }],
    });
  });

  test("reports a scan with only the canaries as clean", () => {
    const report = reportOf([canary(1), canary(LAST)]);

    expect(textOutcome(LEAKS_FOUND_EXIT_CODE, report, "", LAST)).toEqual({
      kind: "clean",
    });
  });

  test("ignores a canary that the text echoes in the middle", () => {
    const report = reportOf([canary(1), canary(5), canary(LAST)]);

    expect(textOutcome(LEAKS_FOUND_EXIT_CODE, report, "", LAST)).toEqual({
      kind: "clean",
    });
  });

  test("keeps a real finding on the first line", () => {
    const report = reportOf([entry("github-pat", 1), canary(1), canary(LAST)]);

    expect(textOutcome(LEAKS_FOUND_EXIT_CODE, report, "", LAST)).toEqual({
      kind: "found",
      findings: [{ rule: "github-pat", line: 1 }],
    });
  });

  test.each([
    ["the first canary is missing", [canary(LAST)]],
    ["the last canary is missing", [canary(1)]],
    ["a canary is on the wrong line", [canary(1), canary(LAST - 1)]],
    ["only a real finding is reported", [entry("github-pat", 3)]],
  ])("fails the scan when %s", (_case, entries) => {
    expect(
      textOutcome(LEAKS_FOUND_EXIT_CODE, reportOf(entries), "", LAST),
    ).toEqual(skipped);
  });

  test("fails the scan when nothing is reported", () => {
    expect(textOutcome(0, EMPTY, "", LAST)).toEqual(skipped);
  });

  test.each([
    ["only the canaries", [canary(1), canary(LAST)]],
    ["a real finding", [canary(1), entry("github-pat", 3), canary(LAST)]],
  ])("fails the scan when stderr has an error despite %s", (_case, entries) => {
    expect(
      textOutcome(
        LEAKS_FOUND_EXIT_CODE,
        reportOf(entries),
        "ERR could not read file\n",
        LAST,
      ),
    ).toEqual({
      kind: "failed",
      detail: `betterleaks exited with code ${LEAKS_FOUND_EXIT_CODE}\n\nERR could not read file`,
    });
  });

  test("fails the scan for a report of another shape", () => {
    expect(textOutcome(0, reportOf([{ rule_id: "x" }]), "", LAST).kind).toBe(
      "failed",
    );
  });
});
