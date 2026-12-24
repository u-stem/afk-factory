import { describe, expect, test } from "bun:test";

import type { BenchResult, RunResult } from "./result";
import { tallyText } from "./tally";

const FINDING = {
  path: "a.ts",
  line: 1,
  label: "must",
  depth: null,
  title: "",
  body: "",
  checked: [],
} as const;

function run(overrides: Partial<RunResult>): RunResult {
  return {
    arm: "A",
    round: 1,
    pr: 1,
    head: "h1",
    status: "reviewed",
    reason: null,
    defects: [{ id: "1-a", hit: true, evidence: [1], reason: "" }],
    findings: [{ ...FINDING, checked: [] }],
    reviewCostUsd: 1,
    judgeCostUsd: 0.1,
    costEstimated: false,
    outsideReads: 0,
    unconfirmedReads: 0,
    models: ["claude-opus-5-6"],
    ...overrides,
  };
}

function defect(hit: boolean | null) {
  return { defects: [{ id: "1-a", hit, evidence: [], reason: "" }] };
}

function result(runs: RunResult[]): BenchResult {
  return {
    startedAt: "2026-12-23T00:00:00.000Z",
    judgeModel: "sonnet",
    arms: {
      A: { prompts: "commit abc", model: null },
      B: { prompts: "the working tree", model: "opus" },
    },
    runs,
  };
}

describe("tallyText", () => {
  test("tells a miss from the rounds without a result", () => {
    const text = tallyText(
      result([
        run({}),
        run({ round: 2, ...defect(false), outsideReads: 1 }),
        run({ round: 3, ...defect(null), unconfirmedReads: 2 }),
        run({
          arm: "B",
          ...defect(null),
          status: "no_report",
          findings: [],
          costEstimated: true,
        }),
        run({
          arm: "B",
          round: 2,
          ...defect(null),
          status: "not_run",
          findings: [],
          reviewCostUsd: 0,
          judgeCostUsd: 0,
          models: [],
        }),
      ]),
    );

    expect(text).toBe(
      [
        "A: prompts from commit abc, model default (ran claude-opus-5-6)",
        "B: prompts from the working tree, model opus (ran claude-opus-5-6)",
        "",
        "defect  A1   A2     A3         B1         B2       B3",
        "1-a     hit  miss*  unjudged?  no report  not run  not run",
        "",
        "   found          findings        cost with judging",
        "A  1 of 2 judged  3 in 3 reports  $3.30",
        "B  0 of 0 judged  0 in 0 reports  up to $1.10",
        "",
        "* read outside the folder and the patch",
        "",
        "? some reads could not be confirmed",
      ].join("\n"),
    );
  });

  test("shows each defect of a commit on its own row", () => {
    const text = tallyText(
      result([
        run({
          defects: [
            { id: "1-a", hit: true, evidence: [1], reason: "" },
            { id: "1-b", hit: false, evidence: [], reason: "" },
          ],
        }),
      ]),
    );

    expect(text).toMatch(/^1-a +hit +not run$/m);
    expect(text).toMatch(/^1-b +miss +not run$/m);
  });
});
