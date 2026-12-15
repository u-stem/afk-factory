import { describe, expect, test } from "bun:test";

import {
  flowStepsOf,
  flowTextOf,
} from "@/client/features/work-items/lib/flow-steps";
import { runStagesOf } from "@/client/features/work-items/lib/run-stages";
import { FLOW_PATTERN_GATES } from "@/shared/flow-pattern";

function labelsOf(...args: Parameters<typeof flowStepsOf>): readonly string[] {
  return flowStepsOf(...args).map((step) => step.label);
}

describe("flowStepsOf", () => {
  test("puts the approval right after the design for the design-first pattern", () => {
    expect(labelsOf("feature", "design_first")).toEqual([
      "準備",
      "設計",
      "人の承認",
      "実装",
      "検証",
      "PR",
      "人の確認",
      "マージ後の CI",
    ]);
  });

  test("puts the approval right after the requirements for the requirements-first pattern", () => {
    expect(labelsOf("feature", "requirements_first")).toEqual([
      "準備",
      "要件",
      "人の承認",
      "実装",
      "検証",
      "PR",
      "人の確認",
      "マージ後の CI",
    ]);
  });

  test("puts an approval after each document for the pattern that has both", () => {
    expect(labelsOf("feature", "requirements_design_first")).toEqual([
      "準備",
      "要件",
      "人の承認",
      "設計",
      "人の承認",
      "実装",
      "検証",
      "PR",
      "人の確認",
      "マージ後の CI",
    ]);
  });

  test("has no approval for the pattern without a gate", () => {
    expect(labelsOf("feature", "implementation")).toEqual([
      "準備",
      "実装",
      "検証",
      "PR",
      "人の確認",
      "マージ後の CI",
    ]);
  });

  test("names the stages of the kind as the stepper does", () => {
    expect(labelsOf("investigation", "investigation")).toEqual([
      "準備",
      "調査",
      "報告",
    ]);
  });

  test("shows the same stages as the stepper of the status tab", () => {
    const stages = runStagesOf("feature", "design_first").map(
      (stage) => stage.label,
    );

    expect(
      flowStepsOf("feature", "design_first")
        .filter((step) => step.kind === "stage")
        .map((step) => step.label),
    ).toEqual(stages);
  });

  test("marks only the approval as a gate", () => {
    expect(
      flowStepsOf("feature", "design_first").filter(
        (step) => step.kind === "gate",
      ),
    ).toHaveLength(FLOW_PATTERN_GATES.design_first.length);
  });

  test("marks the steps after the run", () => {
    expect(
      flowStepsOf("feature", "implementation")
        .filter((step) => step.kind === "after")
        .map((step) => step.label),
    ).toEqual(["人の確認", "マージ後の CI"]);
  });

  test("gives every step its own id, also when a pattern has two gates", () => {
    const ids = flowStepsOf("feature", "requirements_design_first").map(
      (step) => step.id,
    );

    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("flowTextOf", () => {
  test("joins the labels in the order of the flow", () => {
    expect(flowTextOf(flowStepsOf("feature", "design_first"))).toBe(
      "準備、設計、人の承認、実装、検証、PR、人の確認、マージ後の CI",
    );
  });
});
