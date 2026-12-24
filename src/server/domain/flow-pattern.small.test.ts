import { describe, expect, test } from "bun:test";

import {
  combinesGates,
  defaultPatternOf,
  documentsFrom,
  documentsOf,
  FLOW_PATTERN_NAMES,
  FLOW_PATTERNS,
  type FlowPattern,
  type Gate,
  gateAfter,
  type GateReviewNeeds,
  holdsAtGate,
  isFlowPattern,
  isPatternChooser,
  PATTERN_CHOOSERS,
  patternChoicesOf,
  type PatternChooser,
  patternHasStage,
  patternOf,
  patternOfRun,
  STAGE_PARTS,
  type StagePart,
} from "@/server/domain/flow-pattern";
import type { GateDocument } from "@/server/domain/gate-document";
import { WORK_ITEM_KINDS, type WorkItemKind } from "@/server/domain/work-item";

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

describe("patternChoicesOf", () => {
  test.each<[WorkItemKind, readonly FlowPattern[]]>([
    [
      "feature",
      [
        "implementation",
        "requirements_first",
        "design_first",
        "requirements_design_first",
      ],
    ],
    [
      "bug",
      [
        "implementation",
        "requirements_first",
        "design_first",
        "requirements_design_first",
      ],
    ],
    [
      "chore",
      [
        "implementation",
        "requirements_first",
        "design_first",
        "requirements_design_first",
      ],
    ],
    ["setup", ["setup"]],
    ["investigation", ["investigation"]],
    ["review", ["review"]],
  ])("lists the patterns that the kind %s can choose", (kind, patterns) => {
    expect(patternChoicesOf(kind)).toEqual(patterns);
  });

  test.each(WORK_ITEM_KINDS)(
    "puts the default pattern of the kind %s first",
    (kind) => {
      expect(patternChoicesOf(kind)[0]).toBe(defaultPatternOf(kind));
    },
  );
});

describe("patternOf", () => {
  test("gives an item the default pattern of its kind", () => {
    expect(patternOf({ kind: "bug" })).toBe("implementation");
  });

  test("gives an item without a chosen pattern the default of its kind", () => {
    expect(patternOf({ kind: "bug", pattern: null })).toBe("implementation");
  });

  test("gives an item the pattern that a person chose", () => {
    expect(patternOf({ kind: "bug", pattern: "design_first" })).toBe(
      "design_first",
    );
  });
});

describe("patternOfRun", () => {
  test("gives a run the pattern that it started with", () => {
    expect(patternOfRun({ pattern: "design_first" }, "bug")).toBe(
      "design_first",
    );
  });

  test("gives a run with no record the default pattern of the kind", () => {
    expect(patternOfRun({ pattern: null }, "investigation")).toBe(
      "investigation",
    );
  });

  test("gives a run that omits the pattern the default pattern of the kind", () => {
    expect(patternOfRun({}, "bug")).toBe("implementation");
  });
});

describe("isFlowPattern", () => {
  test("is true for a pattern", () => {
    expect(isFlowPattern("design_first")).toBe(true);
  });

  test("is false for a word that is not a pattern", () => {
    expect(isFlowPattern("toString")).toBe(false);
  });
});

describe("FLOW_PATTERN_NAMES", () => {
  test("lists the keys of the patterns", () => {
    const names: readonly string[] = FLOW_PATTERN_NAMES;

    expect([...names].sort()).toEqual(Object.keys(FLOW_PATTERNS).sort());
  });
});

describe("FLOW_PATTERNS", () => {
  test.each<[FlowPattern, readonly StagePart[]]>([
    [
      "implementation",
      ["prepare", "implement", "verify", "pre_pr_review", "publish"],
    ],
    [
      "design_first",
      ["prepare", "design", "implement", "verify", "pre_pr_review", "publish"],
    ],
    [
      "requirements_first",
      [
        "prepare",
        "requirements",
        "implement",
        "verify",
        "pre_pr_review",
        "publish",
      ],
    ],
    [
      "requirements_design_first",
      [
        "prepare",
        "requirements",
        "design",
        "implement",
        "verify",
        "pre_pr_review",
        "publish",
      ],
    ],
    ["setup", ["prepare", "implement", "verify", "publish"]],
    ["investigation", ["prepare", "investigate", "report"]],
    ["review", ["prepare", "review", "report"]],
  ])("orders the stages of %s", (pattern, stages) => {
    const declared: readonly StagePart[] = FLOW_PATTERNS[pattern].stages;

    expect(declared).toEqual(stages);
  });
});

describe("STAGE_PARTS", () => {
  test.each<[StagePart, readonly string[]]>([
    ["prepare", ["preparing"]],
    ["requirements", ["defining_requirements"]],
    ["design", ["designing"]],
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

  test("is true for the design part of the pattern that starts with a design", () => {
    expect(patternHasStage("design_first", "design")).toBe(true);
  });

  test("is false for the design part of the default implementation pattern", () => {
    expect(patternHasStage("implementation", "design")).toBe(false);
  });

  test("is true for the requirements part of the pattern that starts with requirements", () => {
    expect(patternHasStage("requirements_first", "requirements")).toBe(true);
  });

  test("is false for the design part of the pattern that starts with requirements", () => {
    expect(patternHasStage("requirements_first", "design")).toBe(false);
  });
});

describe("documentsOf", () => {
  test.each<[FlowPattern, readonly GateDocument[]]>([
    ["requirements_first", ["requirements"]],
    ["design_first", ["design"]],
    ["requirements_design_first", ["requirements", "design"]],
    ["implementation", []],
    ["setup", []],
  ])("gives the pattern %s the documents %p", (pattern, documents) => {
    expect(documentsOf(pattern)).toEqual(documents);
  });
});

describe("documentsFrom", () => {
  test.each<[FlowPattern, GateDocument, readonly GateDocument[]]>([
    ["requirements_design_first", "requirements", ["requirements", "design"]],
    ["requirements_design_first", "design", ["design"]],
    ["requirements_first", "requirements", ["requirements"]],
    ["requirements_first", "design", []],
    ["design_first", "requirements", []],
    ["implementation", "design", []],
  ])("gives %s from %s the documents %p", (pattern, document, documents) => {
    expect(documentsFrom(pattern, document)).toEqual(documents);
  });
});

describe("the gates of the patterns", () => {
  const PATTERNS = FLOW_PATTERN_NAMES.map(
    (pattern): [FlowPattern, readonly StagePart[], readonly Gate[]] => [
      pattern,
      FLOW_PATTERNS[pattern].stages,
      FLOW_PATTERNS[pattern].gates,
    ],
  );

  test.each(PATTERNS)(
    "puts every gate of %s after a stage that the pattern has",
    (_pattern, stages, gates) => {
      expect(gates.every((gate) => stages.includes(gate.after))).toBe(true);
    },
  );

  test.each(PATTERNS)(
    "puts no gate of %s after the last stage",
    (_pattern, stages, gates) => {
      expect(gates.some((gate) => gate.after === stages.at(-1))).toBe(false);
    },
  );

  test.each(PATTERNS)(
    "puts at most one gate of %s after a stage",
    (_pattern, _stages, gates) => {
      expect(new Set(gates.map((gate) => gate.after)).size).toBe(gates.length);
    },
  );
});

describe("gateAfter", () => {
  test("finds the gate after the design of a pattern that starts with a design", () => {
    expect(gateAfter("design_first", "design")).toEqual({
      after: "design",
      document: "design",
    });
  });

  test("finds the gate after the requirements of a pattern that starts with requirements", () => {
    expect(gateAfter("requirements_first", "requirements")).toEqual({
      after: "requirements",
      document: "requirements",
    });
  });

  test.each<[GateDocument]>([["requirements"], ["design"]])(
    "finds the gate after the %s of the pattern that has both",
    (document) => {
      expect(gateAfter("requirements_design_first", document)).toEqual({
        after: document,
        document,
      });
    },
  );

  test("finds no gate after another stage of the same pattern", () => {
    expect(gateAfter("design_first", "implement")).toBeUndefined();
  });

  test("finds no gate in a pattern that has none", () => {
    expect(gateAfter("implementation", "prepare")).toBeUndefined();
  });
});

// 見るべきことの、すべての組み合わせ。
const NEEDS: readonly GateReviewNeeds[] = [false, true].flatMap((splits) =>
  [false, true].flatMap((openQuestions) =>
    [false, true].flatMap((hardToUndo) =>
      [false, true].flatMap((leftObjections) =>
        [false, true].map((redone) => ({
          splits,
          openQuestions,
          hardToUndo,
          leftObjections,
          redone,
        })),
      ),
    ),
  ),
);
const CHOOSERS: readonly (PatternChooser | null)[] = ["human", "factory", null];
const DOCUMENTS: readonly GateDocument[] = ["requirements", "design"];

// パターンと、選んだものと、書いた文書と、見るべきことの、すべての組み合わせ。
const GATE_CASES = FLOW_PATTERN_NAMES.flatMap((pattern) =>
  CHOOSERS.flatMap((chooser) =>
    DOCUMENTS.flatMap((document) =>
      NEEDS.map((needs) => ({ pattern, chooser, document, needs })),
    ),
  ),
);

// ファクトリーが要件と設計の両方を選んだときだけ、門を1つにまとめる。
const isCombined = (input: (typeof GATE_CASES)[number]): boolean =>
  input.pattern === "requirements_design_first" && input.chooser === "factory";

describe("combinesGates", () => {
  test.each(
    FLOW_PATTERN_NAMES.flatMap((pattern) =>
      CHOOSERS.map((chooser) => ({ pattern, chooser })),
    ),
  )(
    "combines the gates of $pattern chosen by $chooser only for the factory choice of both documents",
    ({ pattern, chooser }) => {
      expect(combinesGates(pattern, chooser)).toBe(
        pattern === "requirements_design_first" && chooser === "factory",
      );
    },
  );
});

describe("holdsAtGate", () => {
  test.each(GATE_CASES.filter((input) => !isCombined(input)))(
    "holds $pattern chosen by $chooser after the $document wherever the pattern has a gate ($needs)",
    (input) => {
      expect(holdsAtGate(input)).toBe(
        gateAfter(input.pattern, input.document) !== undefined,
      );
    },
  );

  test.each(
    GATE_CASES.filter(
      (input) => isCombined(input) && input.document === "requirements",
    ),
  )(
    "never holds after the requirements of the combined gate ($needs)",
    (input) => {
      expect(holdsAtGate(input)).toBe(false);
    },
  );

  test.each(
    GATE_CASES.filter(
      (input) => isCombined(input) && input.document === "design",
    ),
  )(
    "holds after the design of the combined gate only with a need ($needs)",
    (input) => {
      const { splits, openQuestions, hardToUndo, leftObjections, redone } =
        input.needs;

      expect(holdsAtGate(input)).toBe(
        splits || openQuestions || hardToUndo || leftObjections || redone,
      );
    },
  );
});

describe("PATTERN_CHOOSERS", () => {
  test("lists the human before the factory", () => {
    expect(PATTERN_CHOOSERS).toEqual(["human", "factory"]);
  });

  test("accepts a chooser", () => {
    expect(isPatternChooser("factory")).toBe(true);
  });

  test("rejects a value that is not a chooser", () => {
    expect(isPatternChooser("agent")).toBe(false);
  });
});
