import { describe, expect, test } from "bun:test";

import {
  ciDiagnosisPrompt,
  type CiDiagnosisSubject,
} from "@/server/application/ci-repair-prompts";
import { CI_DIAGNOSIS_LIMITS } from "@/server/domain/ci-failure-cause";

const SUBJECT: CiDiagnosisSubject = {
  logs: [
    {
      kind: "read",
      name: "test",
      steps: ["Unit"],
      text: "(fail) adds",
      cut: false,
      clipped: false,
    },
    {
      kind: "read",
      name: "lint",
      steps: [],
      text: "no-console",
      cut: true,
      clipped: false,
    },
  ],
  changedPaths: ["src/changed.ts"],
  diff: "+ added",
  basePaths: ["src/on-main.ts"],
};

function promptOf(change: Partial<CiDiagnosisSubject> = {}): string {
  let nonces = 0;
  return ciDiagnosisPrompt({ ...SUBJECT, ...change }, () => `nonce${++nonces}`);
}

describe("ciDiagnosisPrompt", () => {
  test("numbers each log outside of its fence", () => {
    const prompt = promptOf();

    for (const [number, name] of [
      [1, "test"],
      [2, "lint"],
    ] as const) {
      const note = prompt.indexOf(`番号${number}のジョブ`);
      expect(note).toBeGreaterThan(-1);
      expect(prompt.indexOf(`ジョブ: ${name}`)).toBeGreaterThan(note);
    }
  });

  test("puts the paths and the diff in fences", () => {
    const prompt = promptOf();

    expect(prompt).toMatch(
      /<changed-paths-(\w+)>\s*src\/changed\.ts\s*<\/changed-paths-\1>/u,
    );
    expect(prompt).toMatch(
      /<base-changed-paths-(\w+)>\s*src\/on-main\.ts\s*<\/base-changed-paths-\1>/u,
    );
    expect(prompt).toMatch(
      /<pull-request-diff-(\w+)>\s*\+ added\s*<\/pull-request-diff-\1>/u,
    );
  });

  test("offers no combination when the base did not advance", () => {
    const prompt = promptOf({ basePaths: [] });

    expect(prompt).not.toContain("base-changed-paths");
    expect(prompt).toContain("base_combination: 選ばないでください");
  });

  test("shows the hidden characters of the diff as marks", () => {
    expect(promptOf({ diff: "+ a\u200bb" })).toContain("+ a<hidden U+200B>b");
  });

  test("tells how many hidden characters the marks stand for", () => {
    expect(promptOf({ diff: "+ a\u200b\u200bb\u200b" })).toContain(
      "見えない文字が3個",
    );
  });

  test("tells that the count covers the part of the diff that was left out", () => {
    const diff = `${"x".repeat(CI_DIAGNOSIS_LIMITS.diff)}\u200b`;

    expect(promptOf({ diff })).toContain(
      "省いた所も含めた差分の全体に、見えない文字が1個あります。",
    );
  });

  test("does not speak of marks when the diff has no hidden characters", () => {
    expect(promptOf()).not.toContain("見えない文字");
  });

  test("tells that it left out paths and a part of the diff", () => {
    const prompt = promptOf({
      changedPaths: Array.from(
        { length: CI_DIAGNOSIS_LIMITS.paths + 1 },
        (_, index) => `src/file-${index}.ts`,
      ),
      diff: "x".repeat(CI_DIAGNOSIS_LIMITS.diff + 1),
    });

    expect(prompt).not.toContain(`file-${CI_DIAGNOSIS_LIMITS.paths}.ts`);
    expect(prompt.split("後ろを省いてあります")).toHaveLength(3);
  });
});
