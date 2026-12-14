import { describe, expect, test } from "bun:test";

import {
  defaultPatternOf,
  FLOW_PATTERNS,
  type FlowPattern,
  patternHasStage,
  patternOf,
  STAGE_PARTS,
  type StagePart,
} from "@/server/domain/flow-pattern";
import type { WorkItemKind } from "@/server/domain/work-item";

describe("defaultPatternOf", () => {
  test.each<[WorkItemKind, FlowPattern]>([
    ["feature", "implementation"],
    ["bug", "implementation"],
    ["chore", "implementation"],
    ["setup", "setup"],
    ["investigation", "investigation"],
    ["review", "review"],
  ])("gives the kind %s the pattern %s", (kind, pattern) => {
    expect(defaultPatternOf(kind)).toBe(pattern);
  });
});

describe("patternOf", () => {
  test("gives an item the default pattern of its kind", () => {
    expect(patternOf({ kind: "bug" })).toBe("implementation");
  });
});

describe("FLOW_PATTERNS", () => {
  test.each<[FlowPattern, readonly StagePart[]]>([
    [
      "implementation",
      ["prepare", "implement", "verify", "pre_pr_review", "publish"],
    ],
    ["setup", ["prepare", "implement", "verify", "publish"]],
    ["investigation", ["prepare", "investigate", "report"]],
    ["review", ["prepare", "review", "report"]],
  ])("orders the stages of %s", (pattern, stages) => {
    const declared: readonly StagePart[] = FLOW_PATTERNS[pattern].stages;

    expect(declared).toEqual(stages);
  });

  test("has no gate in any pattern yet", () => {
    expect(
      Object.values(FLOW_PATTERNS).map((definition) => definition.gates),
    ).toEqual([[], [], [], []]);
  });
});

describe("STAGE_PARTS", () => {
  test.each<[StagePart, readonly string[]]>([
    ["prepare", ["preparing"]],
    ["implement", ["implementing"]],
    ["investigate", ["implementing"]],
    ["review", ["implementing", "verifying"]],
    ["verify", ["verifying", "fixing"]],
    ["pre_pr_review", ["publishing"]],
    ["publish", ["publishing"]],
    ["report", ["reporting"]],
  ])("runs %s in the run phases %p", (part, phases) => {
    const declared: readonly string[] = STAGE_PARTS[part].phases;

    expect(declared).toEqual(phases);
  });
});

describe("patternHasStage", () => {
  test("is true for a part the pattern lists", () => {
    expect(patternHasStage("implementation", "pre_pr_review")).toBe(true);
  });

  test("is false for a part the pattern does not list", () => {
    expect(patternHasStage("setup", "pre_pr_review")).toBe(false);
  });
});
