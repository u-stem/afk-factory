import { describe, expect, test } from "bun:test";

import type { CommitLeakFinding } from "@/server/domain/leak-findings";
import {
  LEAKS_FOUND_EXIT_CODE,
  scanOutcome,
  textOutcome,
} from "@/server/infrastructure/gitleaks/gitleaks-outcome";

const COMMIT = "a".repeat(40);
// gitleaks の報告の1件。値の欄は、--redact で伏せた形にする。
const ENTRY = {
  RuleID: "github-pat",
  Description: "GitHub Personal Access Token",
  StartLine: 2,
  Match: "REDACTED",
  Secret: "REDACTED",
  Line: "REDACTED",
  File: "src/config.ts",
  Commit: COMMIT,
  Fingerprint: `${COMMIT}:src/config.ts:github-pat:2`,
};
const FINDING: CommitLeakFinding = {
  kind: "file",
  rule: "github-pat",
  file: "src/config.ts",
  line: 2,
  commit: COMMIT,
};
const REPORT = JSON.stringify([ENTRY]);

describe("scanOutcome", () => {
  test("reports a clean scan", () => {
    expect(scanOutcome(0, "[]", "")).toEqual({ kind: "clean" });
  });

  test("keeps only the rule, file, line and commit of each finding", () => {
    expect(scanOutcome(LEAKS_FOUND_EXIT_CODE, REPORT, "")).toEqual({
      kind: "found",
      findings: [FINDING],
    });
  });

  test("treats findings in the report as found even with exit code 0", () => {
    expect(scanOutcome(0, REPORT, "").kind).toBe("found");
  });

  test.each([
    ["leaks reported with an empty report", LEAKS_FOUND_EXIT_CODE, "[]", ""],
    ["leaks reported without a report", LEAKS_FOUND_EXIT_CODE, undefined, ""],
    ["no report", 0, undefined, ""],
    ["a broken report", 0, "not json", ""],
    ["a report of another shape", 0, '[{"RuleID":1}]', ""],
    ["an error exit code", 1, "[]", ""],
    ["an error exit code with findings", 1, REPORT, ""],
    [
      "an error on stderr after exit code 0",
      0,
      "[]",
      "ERR [git] fatal: bad revision",
    ],
  ])("fails the scan (%s)", (_case, exitCode, report, stderr) => {
    expect(scanOutcome(exitCode, report, stderr).kind).toBe("failed");
  });

  test("names the exit code and the end of stderr in the detail", () => {
    expect(scanOutcome(1, "[]", "ERR bad config\n")).toEqual({
      kind: "failed",
      detail: "gitleaks exited with code 1\n\nERR bad config",
    });
  });

  test("says the report could not be read when stderr is empty", () => {
    expect(scanOutcome(LEAKS_FOUND_EXIT_CODE, "[]", "")).toEqual({
      kind: "failed",
      detail: `gitleaks exited with code ${LEAKS_FOUND_EXIT_CODE} without a readable report`,
    });
  });

  test("keeps only the end of a long stderr", () => {
    const outcome = scanOutcome(1, undefined, `${"x".repeat(5000)}END`);

    expect(outcome).toEqual({
      kind: "failed",
      detail: `gitleaks exited with code 1 without a readable report\n\n${"x".repeat(1997)}END`,
    });
  });
});

describe("textOutcome", () => {
  // 入力の最後の行の番号。
  const LAST = 9;
  // 入力のファイルを `gitleaks dir` で走査した報告の1件。コミットは空になる。
  const entry = (rule: string, line: number) => ({
    RuleID: rule,
    StartLine: line,
    Match: "REDACTED",
    Secret: "REDACTED",
    File: "/tmp/afk-leak-scan-x/batch-0.txt",
    Commit: "",
    Fingerprint: `/tmp/afk-leak-scan-x/batch-0.txt:${rule}:${line}`,
  });
  const canary = (line: number) => entry("afk-factory-canary", line);
  const skipped = {
    kind: "failed",
    detail: "gitleaks skipped part of the text to scan",
  } as const;

  test("keeps only the rule and line of each real finding", () => {
    const report = JSON.stringify([
      canary(1),
      entry("github-pat", 3),
      canary(LAST),
    ]);

    expect(textOutcome(LEAKS_FOUND_EXIT_CODE, report, "", LAST)).toEqual({
      kind: "found",
      findings: [{ rule: "github-pat", line: 3 }],
    });
  });

  test("reports a scan with only the canaries as clean", () => {
    const report = JSON.stringify([canary(1), canary(LAST)]);

    expect(textOutcome(LEAKS_FOUND_EXIT_CODE, report, "", LAST)).toEqual({
      kind: "clean",
    });
  });

  test("ignores a canary that the text echoes in the middle", () => {
    const report = JSON.stringify([canary(1), canary(5), canary(LAST)]);

    expect(textOutcome(LEAKS_FOUND_EXIT_CODE, report, "", LAST)).toEqual({
      kind: "clean",
    });
  });

  test("keeps a real finding on the first line", () => {
    const report = JSON.stringify([
      entry("github-pat", 1),
      canary(1),
      canary(LAST),
    ]);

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
      textOutcome(LEAKS_FOUND_EXIT_CODE, JSON.stringify(entries), "", LAST),
    ).toEqual(skipped);
  });

  test("fails the scan when nothing is reported", () => {
    expect(textOutcome(0, "[]", "", LAST)).toEqual(skipped);
  });

  test.each([
    ["only the canaries", [canary(1), canary(LAST)]],
    ["a real finding", [canary(1), entry("github-pat", 3), canary(LAST)]],
  ])("fails the scan when stderr has an error despite %s", (_case, entries) => {
    expect(
      textOutcome(
        LEAKS_FOUND_EXIT_CODE,
        JSON.stringify(entries),
        "ERR could not read file\n",
        LAST,
      ),
    ).toEqual({
      kind: "failed",
      detail: `gitleaks exited with code ${LEAKS_FOUND_EXIT_CODE}\n\nERR could not read file`,
    });
  });

  test("fails the scan for a report of another shape", () => {
    expect(textOutcome(0, '[{"RuleID":"x"}]', "", LAST).kind).toBe("failed");
  });
});
