import { describe, expect, test } from "bun:test";

import type { CommitLeakFinding } from "@/server/domain/leak-findings";
import {
  LEAKS_FOUND_EXIT_CODE,
  scanOutcome,
  stdinOutcome,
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

describe("stdinOutcome", () => {
  // `gitleaks stdin` の報告の1件。ファイルとコミットは空になる。
  const STDIN_ENTRY = {
    RuleID: "github-pat",
    StartLine: 3,
    Match: "REDACTED",
    Secret: "REDACTED",
    File: "",
    Commit: "",
    Fingerprint: ":github-pat:3",
  };

  test("keeps only the rule and line of each finding", () => {
    expect(
      stdinOutcome(LEAKS_FOUND_EXIT_CODE, JSON.stringify([STDIN_ENTRY]), ""),
    ).toEqual({ kind: "found", findings: [{ rule: "github-pat", line: 3 }] });
  });

  test("reports a clean scan", () => {
    expect(stdinOutcome(0, "[]", "")).toEqual({ kind: "clean" });
  });

  test("fails the scan for a report of another shape", () => {
    expect(stdinOutcome(0, '[{"RuleID":"x"}]', "").kind).toBe("failed");
  });
});
