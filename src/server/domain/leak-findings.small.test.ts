import { describe, expect, test } from "bun:test";

import {
  type CommitLeakFinding,
  leakFoundDetail,
  mergeCommitLeakDetail,
  prTextLeakDetail,
  type PrTextLeakFinding,
} from "@/server/domain/leak-findings";

describe("leakFoundDetail", () => {
  test("lists each finding with the line to allow it", () => {
    const findings: CommitLeakFinding[] = [
      {
        kind: "file",
        rule: "github-pat",
        file: "src/a.ts",
        line: 3,
        commit: "a".repeat(40),
      },
      {
        kind: "file",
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
    const findings: CommitLeakFinding[] = [
      {
        kind: "file",
        rule: "github-pat",
        file: "a.txt",
        line: 1,
        commit: "a".repeat(40),
      },
      {
        kind: "file",
        rule: "github-pat",
        file: "a.txt",
        line: 1,
        commit: "b".repeat(40),
      },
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
    const findings: CommitLeakFinding[] = Array.from(
      { length: 23 },
      (_, index) => ({
        kind: "file",
        rule: "github-pat",
        file: "fixtures.txt",
        line: index + 1,
        commit: "a".repeat(40),
      }),
    );

    expect(leakFoundDetail(findings, 7).split("\n").slice(-2)).toEqual([
      "  to allow a false positive, add this line to .gitleaksignore on the default branch: fixtures.txt:github-pat:20",
      "- and 3 more",
    ]);
  });

  test("lists a finding in a commit message and says it cannot be allowed", () => {
    const findings: CommitLeakFinding[] = [
      { kind: "message", rule: "github-pat", line: 3, commit: "c".repeat(40) },
    ];

    expect(leakFoundDetail(findings, 7)).toBe(
      [
        "secrets were found in the commits to push; nothing was pushed",
        "- github-pat in the message of commit ccccccc, line 3",
        "findings in commit messages cannot be allowed through .gitleaksignore; retrying has the agent write new commits",
      ].join("\n"),
    );
  });

  test("lists a finding in the headers of a commit and says it cannot be allowed", () => {
    const findings: CommitLeakFinding[] = [
      { kind: "header", rule: "github-pat", commit: "c".repeat(40) },
    ];

    expect(leakFoundDetail(findings, 7)).toBe(
      [
        "secrets were found in the commits to push; nothing was pushed",
        "- github-pat in the author, committer or other headers of commit ccccccc",
        "findings in commit messages cannot be allowed through .gitleaksignore; retrying has the agent write new commits",
      ].join("\n"),
    );
  });

  test("lists the same rule in the headers of a commit once", () => {
    const findings: CommitLeakFinding[] = [
      { kind: "header", rule: "github-pat", commit: "c".repeat(40) },
      { kind: "header", rule: "github-pat", commit: "c".repeat(40) },
    ];

    expect(
      leakFoundDetail(findings, 7)
        .split("\n")
        .filter((line) => line.startsWith("- ")),
    ).toEqual([
      "- github-pat in the author, committer or other headers of commit ccccccc",
    ]);
  });

  test("counts message findings toward the entries it lists", () => {
    const findings: CommitLeakFinding[] = Array.from(
      { length: 21 },
      (_, index) => ({
        kind: "message",
        rule: "github-pat",
        line: index + 1,
        commit: "c".repeat(40),
      }),
    );

    expect(leakFoundDetail(findings, 7).split("\n").slice(-2)).toEqual([
      "- and 1 more",
      "findings in commit messages cannot be allowed through .gitleaksignore; retrying has the agent write new commits",
    ]);
  });
});

describe("prTextLeakDetail", () => {
  test("lists findings in the title and the body", () => {
    const findings: PrTextLeakFinding[] = [
      { kind: "pr_text", rule: "github-pat", field: "title", line: 1 },
      { kind: "pr_text", rule: "aws-access-token", field: "body", line: 5 },
    ];

    expect(prTextLeakDetail(findings)).toBe(
      [
        "secrets were found in the pull request text; nothing was pushed",
        "- github-pat in the title",
        "- aws-access-token in the body, line 5",
        "the pull request text cannot be allowed through .gitleaksignore; retrying has the agent write it again",
      ].join("\n"),
    );
  });

  test("lists the same rule on the same line once", () => {
    const findings: PrTextLeakFinding[] = [
      { kind: "pr_text", rule: "github-pat", field: "body", line: 2 },
      { kind: "pr_text", rule: "github-pat", field: "body", line: 2 },
    ];

    expect(prTextLeakDetail(findings).split("\n")).toHaveLength(3);
  });

  test("ends with the number of the entries it left out", () => {
    const findings: PrTextLeakFinding[] = Array.from(
      { length: 22 },
      (_, index) => ({
        kind: "pr_text",
        rule: "github-pat",
        field: "body",
        line: index + 1,
      }),
    );

    expect(prTextLeakDetail(findings).split("\n").slice(-2)).toEqual([
      "- and 2 more",
      "the pull request text cannot be allowed through .gitleaksignore; retrying has the agent write it again",
    ]);
  });
});

describe("mergeCommitLeakDetail", () => {
  test("lists the rule and the line of each finding without the value", () => {
    const findings: PrTextLeakFinding[] = [
      { kind: "pr_text", rule: "github-pat", field: "body", line: 5 },
      { kind: "pr_text", rule: "aws-access-token", field: "body", line: 6 },
    ];

    expect(mergeCommitLeakDetail(findings)).toBe(
      [
        "secrets were found in the merge commit to push; nothing was pushed",
        "- github-pat in line 5",
        "- aws-access-token in line 6",
        "the merge commit takes its author from the global git config of the user; check user.name and user.email",
      ].join("\n"),
    );
  });

  test("lists the same rule on the same line once", () => {
    const findings: PrTextLeakFinding[] = [
      { kind: "pr_text", rule: "github-pat", field: "body", line: 5 },
      { kind: "pr_text", rule: "github-pat", field: "body", line: 5 },
    ];

    expect(mergeCommitLeakDetail(findings).split("\n")).toHaveLength(3);
  });
});
