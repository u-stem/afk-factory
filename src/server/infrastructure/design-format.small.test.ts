import { describe, expect, test } from "bun:test";

import { DESIGN_FIELD_LIMITS } from "@/server/domain/design";
import type { DesignDecision } from "@/server/domain/design-decision";
import type { DesignSectionProblem } from "@/server/domain/design-sections";
import type {
  DesignChild,
  SplitContext,
  SplitProblem,
} from "@/server/domain/work-item-split";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import {
  DESIGN_FORMAT,
  parseStoredDesign,
  stringifyDesign,
} from "@/server/infrastructure/design-format";

// 分ける案を確かめない文脈。要件を書かないパターンの設計と同じである。
const UNSPLITTABLE = { criteriaCount: undefined, splittable: false };

// 分ける案の欄を足す前に保存した設計。
const WITHOUT_SPLIT = {
  summary: "Add a search box",
  approach: "Filter the posts by title.",
  files: ["src/list.ts"],
  openQuestions: ["Should the search ignore case?"],
};

const NO_SPLIT = { children: [], noSplitReason: "One small change" };
const IMPACT = "The list of the drafts uses the same component.";
const SECTIONS = [{ kind: "test", text: "Narrow the list." } as const];
const WITHOUT_DETAILS = { ...WITHOUT_SPLIT, split: NO_SPLIT };
const WITHOUT_DECISION = {
  ...WITHOUT_DETAILS,
  details: { impact: IMPACT, sections: SECTIONS },
};
const DECISION = {
  irreversible: ["The old list is deleted."],
  personSteps: [{ at: "before_merge", text: "Export the old list." }],
  notDoing: ["A search over the comments"],
  alternatives: [{ option: "A new page", reason: "One more click" }],
} satisfies DesignDecision;
const VALID = { ...WITHOUT_DECISION, decision: DECISION };

// エージェントの答え。影響の範囲と節は、設計と違い、まとめない。
const ANSWER = {
  ...WITHOUT_DETAILS,
  impact: IMPACT,
  sections: SECTIONS,
  notApplicable: [
    "screen",
    "data",
    "interface",
    "flow",
    "security",
    "migration",
    "operation",
  ],
  decision: DECISION,
};

const CHILD = {
  title: "Add the box",
  description: "Put a search box above the list.",
  criteria: [1],
  order: 1,
  dependsOn: [],
  sections: ["test"],
} satisfies DesignChild;
const SECOND_CHILD = {
  title: "Filter the list",
  description: "Narrow the list.",
  criteria: [2],
  order: 2,
  dependsOn: [1],
  sections: [],
} satisfies DesignChild;
const SPLIT = { children: [CHILD, SECOND_CHILD], noSplitReason: "" };

describe("DESIGN_FORMAT.jsonSchema", () => {
  test("names every field as required", () => {
    expect(JSON.parse(DESIGN_FORMAT.jsonSchema).required).toEqual([
      "summary",
      "approach",
      "impact",
      "sections",
      "notApplicable",
      "files",
      "openQuestions",
      "split",
      "decision",
    ]);
  });

  test("does not put a limit of the length or of the count in the schema", () => {
    expect(DESIGN_FORMAT.jsonSchema).not.toMatch(
      /maxLength|minLength|maxItems|minItems/,
    );
  });

  test.each([
    ["does not split", ANSWER],
    ["splits", { ...ANSWER, split: SPLIT }],
  ])(
    "is satisfied by the answer that the reader reads, when it %s",
    (_case, answer) => {
      expect(satisfiesJsonSchema(DESIGN_FORMAT.jsonSchema, answer)).toBe(true);
    },
  );

  test("asks for more than the reader needs", () => {
    expect(
      satisfiesJsonSchema(DESIGN_FORMAT.jsonSchema, {
        summary: "S",
        approach: "A",
      }),
    ).toBe(false);
  });
});

describe("DESIGN_FORMAT.parse", () => {
  test("reads an answer of the shape", () => {
    expect(DESIGN_FORMAT.parse(ANSWER, UNSPLITTABLE)).toEqual({
      kind: "read",
      design: VALID,
    });
  });

  test("takes the lists that were left out as empty", () => {
    expect(
      DESIGN_FORMAT.parse(
        {
          summary: "S",
          approach: "A",
          split: NO_SPLIT,
          impact: IMPACT,
          sections: SECTIONS,
          notApplicable: ANSWER.notApplicable,
          decision: DECISION,
        },
        UNSPLITTABLE,
      ),
    ).toEqual({
      kind: "read",
      design: {
        summary: "S",
        approach: "A",
        files: [],
        openQuestions: [],
        split: NO_SPLIT,
        details: { impact: IMPACT, sections: SECTIONS },
        decision: DECISION,
      },
    });
  });

  test.each<[string, unknown]>([
    ["left out", undefined],
    ["without one of its lists", { ...DECISION, irreversible: undefined }],
    [
      "with a time that does not exist",
      { ...DECISION, personSteps: [{ at: "before", text: "Export it." }] },
    ],
  ])(
    "refuses an answer whose decision is %s, and says why",
    (_name, decision) => {
      expect(
        DESIGN_FORMAT.parse({ ...ANSWER, decision }, UNSPLITTABLE),
      ).toEqual({
        kind: "invalid",
        problem: "no_decision",
      });
    },
  );

  test.each<[string, DesignSectionProblem]>([
    ["impact", "no_impact"],
    ["sections", "missing_section"],
    ["notApplicable", "missing_section"],
  ])("refuses an answer that left out `%s`, and says why", (field, problem) => {
    expect(
      DESIGN_FORMAT.parse({ ...ANSWER, [field]: undefined }, UNSPLITTABLE),
    ).toMatchObject({ kind: "invalid", problem });
  });

  test("reads nothing from a kind of section that does not exist", () => {
    expect(
      DESIGN_FORMAT.parse(
        { ...ANSWER, sections: [{ kind: "other", text: "Text" }] },
        UNSPLITTABLE,
      ),
    ).toEqual({ kind: "invalid" });
  });

  test("does not cut a field over the limit, and says which one", () => {
    expect(
      DESIGN_FORMAT.parse(
        {
          ...ANSWER,
          summary: "s".repeat(DESIGN_FIELD_LIMITS.summary + 10),
        },
        UNSPLITTABLE,
      ),
    ).toEqual({
      kind: "over_limit",
      exceeded: [{ field: "summary", limit: DESIGN_FIELD_LIMITS.summary }],
    });
  });

  test.each([
    ["not an object", "text"],
    ["null", null],
    ["a summary that is not text", { ...ANSWER, summary: 1 }],
    ["files that are not a list", { ...ANSWER, files: "src/list.ts" }],
    ["an empty summary", { ...ANSWER, summary: "" }],
    ["an empty approach", { ...ANSWER, approach: " " }],
  ])("reads nothing from %s", (_case, value) => {
    expect(DESIGN_FORMAT.parse(value, UNSPLITTABLE)).toEqual({
      kind: "invalid",
    });
  });
});

describe("DESIGN_FORMAT.parse with a split", () => {
  const TWO_CRITERIA = { criteriaCount: 2, splittable: true };

  test("reads a split of the right shape", () => {
    expect(
      DESIGN_FORMAT.parse({ ...ANSWER, split: SPLIT }, TWO_CRITERIA),
    ).toEqual({ kind: "read", design: { ...VALID, split: SPLIT } });
  });

  test("takes the reason that was left out next to children as empty", () => {
    expect(
      DESIGN_FORMAT.parse(
        { ...ANSWER, split: { children: [CHILD, SECOND_CHILD] } },
        TWO_CRITERIA,
      ),
    ).toEqual({ kind: "read", design: { ...VALID, split: SPLIT } });
  });

  test("takes the sections that a child left out as none, and says what belongs to no child", () => {
    const bare = ({ sections: _sections, ...child }: typeof CHILD) => child;

    expect(
      DESIGN_FORMAT.parse(
        {
          ...ANSWER,
          split: { children: [bare(CHILD), SECOND_CHILD], noSplitReason: "" },
        },
        TWO_CRITERIA,
      ),
    ).toEqual({
      kind: "invalid",
      problem: "unassigned_section",
      kinds: ["test"],
    });
  });

  test("takes the children that were left out next to a reason as empty", () => {
    expect(
      DESIGN_FORMAT.parse(
        { ...ANSWER, split: { noSplitReason: "One small change" } },
        TWO_CRITERIA,
      ),
    ).toEqual({ kind: "read", design: VALID });
  });

  test.each<[string, unknown, SplitContext, SplitProblem]>([
    ["no split", undefined, TWO_CRITERIA, "no_reason"],
    ["an empty split", {}, TWO_CRITERIA, "no_reason"],
    [
      "no children and an empty reason",
      { children: [], noSplitReason: "" },
      UNSPLITTABLE,
      "no_reason",
    ],
    [
      "children of an item that cannot split",
      SPLIT,
      UNSPLITTABLE,
      "not_splittable",
    ],
    [
      "a criterion that no child takes",
      SPLIT,
      { criteriaCount: 3, splittable: true },
      "gap",
    ],
  ])("refuses %s, and says why", (_case, split, context, problem) => {
    expect(DESIGN_FORMAT.parse({ ...ANSWER, split }, context)).toEqual({
      kind: "invalid",
      problem,
    });
  });

  test("does not cut the children over the limit, and says so", () => {
    const children = Array.from(
      { length: DESIGN_FIELD_LIMITS.children + 1 },
      (_, index) => ({ ...CHILD, criteria: [index + 1], order: index + 1 }),
    );

    expect(
      DESIGN_FORMAT.parse(
        { ...ANSWER, split: { children, noSplitReason: "" } },
        { criteriaCount: children.length, splittable: true },
      ),
    ).toEqual({
      kind: "over_limit",
      exceeded: [{ field: "children", limit: DESIGN_FIELD_LIMITS.children }],
    });
  });

  test.each([
    ["a split that is not an object", "none"],
    ["children that are not a list", { children: {}, noSplitReason: "" }],
    [
      "a criterion that is not a number",
      { children: [{ ...CHILD, criteria: ["1"] }], noSplitReason: "" },
    ],
  ])("reads nothing from %s", (_case, split) => {
    expect(DESIGN_FORMAT.parse({ ...ANSWER, split }, TWO_CRITERIA)).toEqual({
      kind: "invalid",
    });
  });
});

describe("parseStoredDesign", () => {
  test("reads back a stored design", () => {
    expect(parseStoredDesign(stringifyDesign(VALID))).toEqual(VALID);
  });

  test("reads back a stored design with its split", () => {
    const design = { ...VALID, split: SPLIT };

    expect(parseStoredDesign(stringifyDesign(design))).toEqual(design);
  });

  test("reads a row stored before the split as a design without one", () => {
    expect(parseStoredDesign(JSON.stringify(WITHOUT_SPLIT))).toEqual(
      WITHOUT_SPLIT,
    );
  });

  test("reads a row stored before the impact as a design without one", () => {
    expect(parseStoredDesign(JSON.stringify(WITHOUT_DETAILS))).toEqual(
      WITHOUT_DETAILS,
    );
  });

  test("reads a row stored before the decision as a design without one", () => {
    expect(parseStoredDesign(JSON.stringify(WITHOUT_DECISION))).toEqual(
      WITHOUT_DECISION,
    );
  });

  test("does not cut a stored field that is over the limit", () => {
    const approach = "a".repeat(DESIGN_FIELD_LIMITS.approach + 5);

    expect(
      parseStoredDesign(stringifyDesign({ ...VALID, approach }))?.approach,
    ).toBe(approach);
  });

  test.each([
    ["text that is not JSON", "not json"],
    ["JSON of another shape", '{"summary":1}'],
    ["a JSON array", "[]"],
  ])("reads nothing from %s", (_case, text) => {
    expect(parseStoredDesign(text)).toBeUndefined();
  });
});

describe("stringifyDesign", () => {
  test("writes the split after the four fields, with the fields of the children only", () => {
    const withExtra = { ...CHILD, extra: 1 };
    const stored = JSON.parse(
      stringifyDesign({
        ...VALID,
        split: { children: [withExtra, SECOND_CHILD], noSplitReason: "" },
      }),
    );

    expect([Object.keys(stored), stored.split]).toEqual([
      [
        "summary",
        "approach",
        "files",
        "openQuestions",
        "split",
        "details",
        "decision",
      ],
      SPLIT,
    ]);
  });

  test("writes the impact and the sections with their fields only", () => {
    const stored = JSON.parse(
      stringifyDesign({
        ...VALID,
        details: {
          impact: IMPACT,
          sections: SECTIONS.map((section) => ({ ...section, extra: 1 })),
        },
      }),
    );

    expect(stored.details).toEqual({ impact: IMPACT, sections: SECTIONS });
  });

  test("writes the decision with its fields only", () => {
    const withExtra = <T extends object>(items: readonly T[]) =>
      items.map((item) => ({ ...item, extra: 1 }));
    const stored = JSON.parse(
      stringifyDesign({
        ...VALID,
        decision: {
          ...DECISION,
          personSteps: withExtra(DECISION.personSteps),
          alternatives: withExtra(DECISION.alternatives),
        },
      }),
    );

    expect(stored.decision).toEqual(DECISION);
  });

  test("writes the four fields only for a design without a split", () => {
    const withExtra = { ...WITHOUT_SPLIT, extra: 1 };

    expect(Object.keys(JSON.parse(stringifyDesign(withExtra)))).toEqual([
      "summary",
      "approach",
      "files",
      "openQuestions",
    ]);
  });
});
