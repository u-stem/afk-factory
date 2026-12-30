import { describe, expect, test } from "bun:test";

import {
  COORDINATION_OPENING,
  coordinationPrompt,
  coordinationReportPrompt,
} from "@/server/application/run-work-item-coordination-prompts";
import type {
  ReviewFinding,
  ReviewReport,
} from "@/server/domain/pull-request-review";

const finding = (title: string): ReviewFinding => ({
  path: "src/a.ts",
  line: 3,
  label: "must",
  depth: null,
  aspect: "security",
  title,
  body: "It breaks.",
  checked: [],
});

const REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "Open to an attack.",
  findings: [finding("One"), finding("Two")],
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: ["security"],
  headSha: "a".repeat(40),
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

const promptOf = (
  over: Partial<Parameters<typeof coordinationPrompt>[0]> = {},
) =>
  coordinationPrompt(
    {
      item: { title: "Add search", description: "Make it fast." },
      patchPath: "/data/runs/run-1/pre-pr-review.patch",
      headSha: REPORT.headSha,
      criteria: [],
      constraints: [],
      reports: [REPORT],
      findings: REPORT.findings,
      ...over,
    },
    () => "n1",
  );

describe("coordinationPrompt", () => {
  test("starts with the opening sentence that other code tells it by", () => {
    expect(promptOf().startsWith(COORDINATION_OPENING)).toBe(true);
  });

  test("tells where the change is", () => {
    expect(
      ["/data/runs/run-1/pre-pr-review.patch", REPORT.headSha].filter(
        (part) => !promptOf().includes(part),
      ),
    ).toEqual([]);
  });

  test("tells how many hidden characters the patch has", () => {
    expect(promptOf({ hiddenCharacters: 2 })).toContain(
      "見えない文字が2個あります。",
    );
  });

  // いつもの読み手は、ほかのサブタスクのパッチも読む。まとめ役のパッチに印がなくても、指摘には印が出る。
  test("tells what a mark stands for when only a finding quotes one", () => {
    expect(
      promptOf({ findings: [finding("Uses <hidden U+200B> in a name")] }),
    ).toContain("ファイルには、印ではなく、その番号の文字そのものがあります。");
  });

  test("does not speak of hidden characters when the patch has none", () => {
    expect(promptOf()).not.toContain("見えない文字");
  });

  // まとめ役は、新しい指摘を足せない。
  test("does not ask to treat the hidden characters as a flaw", () => {
    expect(promptOf({ hiddenCharacters: 2 })).not.toContain(
      "欠陥として扱ってください",
    );
  });

  test("numbers the findings from 1, one line each", () => {
    const lines = promptOf()
      .split("\n")
      .filter((line) => line.startsWith('{"number":'));

    expect(lines.map((line) => line.slice(0, 11))).toEqual([
      '{"number":1',
      '{"number":2',
    ]);
  });

  test("hands the summary of each reader with its aspects", () => {
    expect(promptOf()).toContain(
      '{"aspects":["security"],"summary":"Open to an attack."}',
    );
  });

  test.each([
    [{ criteria: ["Sorted"] }, "<acceptance-criteria-n1> の区切り"],
    [{ constraints: ["Fast"] }, "<constraints-n1> の区切り"],
  ])(
    "tells where the conditions are only when there are any: %j",
    (over, text) => {
      expect(
        [promptOf(over), promptOf()].map((one) => one.includes(text)),
      ).toEqual([true, false]);
    },
  );
});

describe("coordinationReportPrompt", () => {
  test("says that the previous answer was malformed when it asks again", () => {
    expect(
      [true, false].map((retry) =>
        coordinationReportPrompt(retry, false, "structured").includes(
          "前の答えは、決まった形ではありませんでした。",
        ),
      ),
    ).toEqual([true, false]);
  });

  test("asks to copy the line of each criterion only when there are criteria", () => {
    expect(
      [true, false].map((withCriteria) =>
        coordinationReportPrompt(false, withCriteria, "structured").includes(
          "受け入れ条件ごとの行が",
        ),
      ),
    ).toEqual([true, false]);
  });

  test("describes the JSON only when the answer is text", () => {
    expect(
      (["text", "structured"] as const).map((form) =>
        coordinationReportPrompt(false, false, form).includes(
          "`summary`、`merged`、`dropped` を持つ、JSON の値1つです。",
        ),
      ),
    ).toEqual([true, false]);
  });
});
