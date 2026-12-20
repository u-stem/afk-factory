import { describe, expect, test } from "bun:test";

import {
  type CheckResult,
  finalReport,
  invalidConfigMessage,
  statusLine,
} from "./report";

function resultOf(name: string, exitCode: number, output = ""): CheckResult {
  return {
    check: { name, run: `run-${name}` },
    exitCode,
    output,
    durationMs: 1234,
  };
}

describe("statusLine", () => {
  test.each([
    ["passed", 0, "PASS lint (1.2s)"],
    ["failed", 2, "FAIL lint (1.2s)"],
  ])("shows the outcome and the time (%s)", (_case, exitCode, line) => {
    expect(statusLine(resultOf("lint", exitCode))).toBe(line);
  });
});

describe("finalReport", () => {
  test("is one line when every check passed", () => {
    expect(finalReport([resultOf("lint", 0, "noise")])).toBe(
      "All 1 checks passed.",
    );
  });

  test("shows only the failed checks and names them in the last line", () => {
    expect(
      finalReport([
        resultOf("lint", 1, "bad line\n"),
        resultOf("audit", 0, "noise"),
        resultOf("knip", 2),
      ]),
    ).toBe(
      [
        "",
        "===== lint failed (exit code 1): run-lint",
        "bad line",
        "",
        "===== knip failed (exit code 2): run-knip",
        "(no output)",
        "",
        "2 of 3 checks failed: lint, knip",
      ].join("\n"),
    );
  });
});

describe("invalidConfigMessage", () => {
  test("names the place and the problem of each issue", () => {
    expect(
      invalidConfigMessage({
        items: [
          { kind: "shape", path: "checks.0.run", problem: "missing" },
          { kind: "shape", path: "", problem: "invalid" },
        ],
        omitted: 3,
      }),
    ).toBe(
      [
        ".afk-factory/config.json is invalid:",
        "- checks.0.run: missing",
        "- (the whole file): invalid",
        "- and 3 more",
      ].join("\n"),
    );
  });

  test("says that the file is not JSON", () => {
    expect(
      invalidConfigMessage({ items: [{ kind: "json" }], omitted: 0 }),
    ).toBe(".afk-factory/config.json is invalid:\n- not valid JSON");
  });
});
