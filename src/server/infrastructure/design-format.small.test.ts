import { describe, expect, test } from "bun:test";

import { DESIGN_FIELD_LIMITS } from "@/server/domain/design";
import type {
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
const VALID = { ...WITHOUT_SPLIT, split: NO_SPLIT };

const CHILD = {
  title: "Add the box",
  description: "Put a search box above the list.",
  criteria: [1],
  order: 1,
  dependsOn: [],
};
const SECOND_CHILD = {
  title: "Filter the list",
  description: "Narrow the list.",
  criteria: [2],
  order: 2,
  dependsOn: [1],
};
const SPLIT = { children: [CHILD, SECOND_CHILD], noSplitReason: "" };

describe("DESIGN_FORMAT.jsonSchema", () => {
  test("names every field as required", () => {
    expect(JSON.parse(DESIGN_FORMAT.jsonSchema).required).toEqual([
      "summary",
      "approach",
      "files",
      "openQuestions",
      "split",
    ]);
  });

  test("does not put a limit of the length or of the count in the schema", () => {
    expect(DESIGN_FORMAT.jsonSchema).not.toMatch(
      /maxLength|minLength|maxItems|minItems/,
    );
  });

  test.each([
    ["does not split", VALID],
    ["splits", { ...WITHOUT_SPLIT, split: SPLIT }],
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
    expect(DESIGN_FORMAT.parse(VALID, UNSPLITTABLE)).toEqual({
      kind: "read",
      design: VALID,
    });
  });

  test("takes the lists that were left out as empty", () => {
    expect(
      DESIGN_FORMAT.parse(
        { summary: "S", approach: "A", split: NO_SPLIT },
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
      },
    });
  });

  test("does not cut a field over the limit, and says which one", () => {
    expect(
      DESIGN_FORMAT.parse(
        {
          ...VALID,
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
    ["a summary that is not text", { ...VALID, summary: 1 }],
    ["files that are not a list", { ...VALID, files: "src/list.ts" }],
    ["an empty summary", { ...VALID, summary: "" }],
    ["an empty approach", { ...VALID, approach: " " }],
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
      DESIGN_FORMAT.parse({ ...VALID, split: SPLIT }, TWO_CRITERIA),
    ).toEqual({ kind: "read", design: { ...VALID, split: SPLIT } });
  });

  test("takes the reason that was left out next to children as empty", () => {
    expect(
      DESIGN_FORMAT.parse(
        { ...VALID, split: { children: [CHILD, SECOND_CHILD] } },
        TWO_CRITERIA,
      ),
    ).toEqual({ kind: "read", design: { ...VALID, split: SPLIT } });
  });

  test("takes the children that were left out next to a reason as empty", () => {
    expect(
      DESIGN_FORMAT.parse(
        { ...VALID, split: { noSplitReason: "One small change" } },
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
    expect(DESIGN_FORMAT.parse({ ...VALID, split }, context)).toEqual({
      kind: "invalid",
      split: problem,
    });
  });

  test("does not cut the children over the limit, and says so", () => {
    const children = Array.from(
      { length: DESIGN_FIELD_LIMITS.children + 1 },
      (_, index) => ({ ...CHILD, criteria: [index + 1], order: index + 1 }),
    );

    expect(
      DESIGN_FORMAT.parse(
        { ...VALID, split: { children, noSplitReason: "" } },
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
    expect(DESIGN_FORMAT.parse({ ...VALID, split }, TWO_CRITERIA)).toEqual({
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
      ["summary", "approach", "files", "openQuestions", "split"],
      SPLIT,
    ]);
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
