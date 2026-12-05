import { describe, expect, test } from "bun:test";

import { leakFoundDetail } from "@/server/domain/leak-findings";

describe("leakFoundDetail", () => {
  test("lists each finding with the line to allow it", () => {
    const findings = [
      { rule: "github-pat", file: "src/a.ts", line: 3, commit: "a".repeat(40) },
      {
        rule: "aws-access-token",
        file: "b.env",
        line: 1,
        commit: "b".repeat(40),
      },
    ];

    expect(leakFoundDetail(findings, 7)).toBe(
      [
        "secrets were found in the commits to push; nothing was pushed",
        "- github-pat in src/a.ts:3 (commit aaaaaaa)",
        "  to allow a false positive, add this line to .gitleaksignore on the default branch: src/a.ts:github-pat:3",
        "- aws-access-token in b.env:1 (commit bbbbbbb)",
        "  to allow a false positive, add this line to .gitleaksignore on the default branch: b.env:aws-access-token:1",
      ].join("\n"),
    );
  });

  test("collapses findings with the same ignore line into one entry", () => {
    const findings = [
      { rule: "github-pat", file: "a.txt", line: 1, commit: "a".repeat(40) },
      { rule: "github-pat", file: "a.txt", line: 1, commit: "b".repeat(40) },
    ];

    expect(leakFoundDetail(findings, 7)).toBe(
      [
        "secrets were found in the commits to push; nothing was pushed",
        "- github-pat in a.txt:1 (commits aaaaaaa, bbbbbbb)",
        "  to allow a false positive, add this line to .gitleaksignore on the default branch: a.txt:github-pat:1",
      ].join("\n"),
    );
  });

  test("ends with the number of the entries it left out", () => {
    const findings = Array.from({ length: 23 }, (_, index) => ({
      rule: "github-pat",
      file: "fixtures.txt",
      line: index + 1,
      commit: "a".repeat(40),
    }));

    expect(leakFoundDetail(findings, 7).split("\n").slice(-2)).toEqual([
      "  to allow a false positive, add this line to .gitleaksignore on the default branch: fixtures.txt:github-pat:20",
      "- and 3 more",
    ]);
  });
});
