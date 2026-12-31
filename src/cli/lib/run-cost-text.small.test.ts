import { describe, expect, test } from "bun:test";

import { costBreakdownRows } from "@/cli/lib/run-cost-text";
import type { WorkItemKind } from "@/shared/api-types";

type Breakdown = Parameters<typeof costBreakdownRows>[0];
type Step = Breakdown["steps"][number];

const OPUS = "claude-opus-5-6";
const HAIKU = "claude-haiku-5-5";

function step(
  label: Step["label"],
  costUsd: number | null,
  ...parts: Step["parts"]
): Step {
  return { label, costUsd, parts };
}

function part(
  model: string | null,
  effort: string | null,
  costUsd: number | null,
) {
  return { model, effort, costUsd };
}

// 行を、種類、工程、モデルと effort、費用の並びにする。
function rowsOf(
  steps: readonly Step[],
  options: { kind?: WorkItemKind; unrecordedUsd?: number } = {},
) {
  const { kind = "feature", unrecordedUsd = null } = options;
  return costBreakdownRows({ steps, unrecordedUsd }, kind).map((row) => [
    row.kind,
    row.step,
    row.modelAndEffort,
    row.cost,
  ]);
}

describe("costBreakdownRows", () => {
  test("writes a step that ran on one model and one effort in one row", () => {
    expect(
      rowsOf([step("implementing", 1.5, part(OPUS, "medium", 1.5))]),
    ).toEqual([["step", "実装", "claude-opus-5-6 · effort medium", "$1.50"]]);
  });

  test("writes the pairs of a mixed step under its sum", () => {
    expect(
      rowsOf([
        step(
          "implementing",
          2.6,
          part(OPUS, "medium", 2.3),
          part(HAIKU, null, 0.3),
        ),
      ]),
    ).toEqual([
      ["step", "実装", null, "$2.60"],
      ["part", "実装", "claude-opus-5-6 · effort medium", "$2.30"],
      ["part", "実装", "claude-haiku-5-5 · effort 記録なし", "$0.30"],
    ]);
  });

  test("tells a cost that is not recorded from a cost of zero", () => {
    expect(
      rowsOf([
        step("claim_checking", null),
        step("publishing", 0, part(OPUS, "low", 0)),
        step("fixing", null, part(null, null, null)),
      ]),
    ).toEqual([
      ["step", "本文の確認", null, "記録なし"],
      ["step", "PR", "claude-opus-5-6 · effort low", "$0.00"],
      ["step", "直し", "モデル名なし · effort 記録なし", "記録なし"],
    ]);
  });

  test("puts what is not recorded in the last row", () => {
    expect(
      rowsOf([step("implementing", 1, part(OPUS, "low", 1))], {
        unrecordedUsd: 0.2,
      }).at(-1),
    ).toEqual(["unrecorded", "内訳の記録なし", null, "$0.20"]);
  });

  test("gives every kind of launch of a feature a step of its own", () => {
    const labels = [
      "defining_requirements",
      "designing",
      "refuting_design",
      "drawing_mockup",
      "drawing_overview",
      "implementing",
      "fixing",
      "pre_reviewing",
      "fixing_findings",
      "publishing",
      "claim_checking",
      "replying",
    ] as const;

    expect(
      rowsOf(labels.map((label) => step(label, null))).map(([, name]) => name),
    ).toEqual([
      "要件",
      "設計",
      "設計の反証",
      "画面のモックアップ",
      "設計の要点",
      "実装",
      "直し",
      "PR 前のレビュー",
      "指摘の直し",
      "PR",
      "本文の確認",
      "回答",
    ]);
  });

  describe("for launches that have the same name to people", () => {
    test("adds them into one step at the place of the first", () => {
      expect(
        rowsOf(
          [
            step("implementing", 1, part(OPUS, "high", 1)),
            step("reporting", 0.5, part(OPUS, "high", 0.5)),
            step(
              "verifying",
              2.5,
              part(HAIKU, "high", 2),
              part(OPUS, "high", 0.5),
            ),
          ],
          { kind: "review" },
        ),
      ).toEqual([
        ["step", "レビュー", null, "$3.50"],
        ["part", "レビュー", "claude-haiku-5-5 · effort high", "$2.00"],
        ["part", "レビュー", "claude-opus-5-6 · effort high", "$1.50"],
        ["step", "報告", "claude-opus-5-6 · effort high", "$0.50"],
      ]);
    });

    test("leaves out a pair without a cost and an effort when the other launch knows the effort", () => {
      expect(
        rowsOf(
          [
            step("implementing", null, part(OPUS, null, null)),
            step("verifying", 1, part(OPUS, "high", 1)),
          ],
          { kind: "review" },
        ),
      ).toEqual([
        ["step", "レビュー", "claude-opus-5-6 · effort high", "$1.00"],
      ]);
    });
  });

  test("keeps the most expensive pair first and the pair without a cost last", () => {
    expect(
      rowsOf([
        step(
          "implementing",
          1,
          part(HAIKU, "low", null),
          part(OPUS, "low", 0),
          part(OPUS, "high", 1),
        ),
      ]).map(([, , name]) => name),
    ).toEqual([
      null,
      "claude-opus-5-6 · effort high",
      "claude-opus-5-6 · effort low",
      "claude-haiku-5-5 · effort low",
    ]);
  });
});
