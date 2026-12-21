import { describe, expect, test } from "bun:test";

import { DESIGN_FIELD_LIMITS } from "@/server/domain/design";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import {
  DESIGN_FORMAT,
  parseStoredDesign,
  stringifyDesign,
} from "@/server/infrastructure/design-format";

// 分ける案を確かめない文脈。要件を書かないパターンの設計と同じである。
const UNSPLITTABLE = { criteriaCount: undefined, splittable: false };

const VALID = {
  summary: "Add a search box",
  approach: "Filter the posts by title.",
  files: ["src/list.ts"],
  openQuestions: ["Should the search ignore case?"],
};

const CHILD = {
  title: "Add the box",
  description: "Put a search box above the list.",
  criteria: [1],
  order: 1,
  dependsOn: [],
};
const SPLIT = { children: [CHILD], noSplitReason: "" };

describe("DESIGN_FORMAT.jsonSchema", () => {
  test("names the four fields as required", () => {
    expect(JSON.parse(DESIGN_FORMAT.jsonSchema).required).toEqual([
      "summary",
      "approach",
      "files",
      "openQuestions",
    ]);
  });

  test("does not put a limit of the length or of the count in the schema", () => {
    expect(DESIGN_FORMAT.jsonSchema).not.toMatch(
      /maxLength|minLength|maxItems|minItems/,
    );
  });

  test("is satisfied by the answer that the reader reads", () => {
    expect(satisfiesJsonSchema(DESIGN_FORMAT.jsonSchema, VALID)).toBe(true);
  });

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
      DESIGN_FORMAT.parse({ summary: "S", approach: "A" }, UNSPLITTABLE),
    ).toEqual({
      kind: "read",
      design: { summary: "S", approach: "A", files: [], openQuestions: [] },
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
  const ONE_CRITERION = { criteriaCount: 1, splittable: true };

  test("reads the split of an answer, against the context", () => {
    expect(
      DESIGN_FORMAT.parse({ ...VALID, split: SPLIT }, ONE_CRITERION),
    ).toEqual({
      kind: "read",
      design: { ...VALID, split: SPLIT },
    });
  });

  test.each([
    [
      "children of an item that cannot split",
      SPLIT,
      { criteriaCount: undefined, splittable: false },
    ],
    [
      "a criterion that no child takes",
      SPLIT,
      { criteriaCount: 3, splittable: true },
    ],
    [
      "more children than the limit",
      {
        children: Array.from(
          { length: DESIGN_FIELD_LIMITS.children + 1 },
          (_, index) => ({ ...CHILD, criteria: [index + 1], order: index + 1 }),
        ),
        noSplitReason: "",
      },
      { criteriaCount: DESIGN_FIELD_LIMITS.children + 1, splittable: true },
    ],
  ])(
    "reads a split with %s as no split, while the split is not asked for",
    (_case, split, context) => {
      expect(DESIGN_FORMAT.parse({ ...VALID, split }, context)).toEqual({
        kind: "read",
        design: VALID,
      });
    },
  );

  test("still refuses the other fields when it leaves the split out", () => {
    expect(
      DESIGN_FORMAT.parse(
        { ...VALID, summary: "", split: SPLIT },
        UNSPLITTABLE,
      ),
    ).toEqual({ kind: "invalid" });
  });

  test("reads an answer without a split, and without a reason, as before", () => {
    expect(DESIGN_FORMAT.parse(VALID, ONE_CRITERION)).toEqual({
      kind: "read",
      design: VALID,
    });
  });

  test.each([
    ["a split that is not an object", "none"],
    ["children that are not a list", { children: {}, noSplitReason: "" }],
    [
      "a criterion that is not a number",
      {
        children: [{ ...CHILD, criteria: ["1"] }],
        noSplitReason: "",
      },
    ],
    ["a split without a reason", { children: [] }],
  ])(
    "reads %s as no split, while the split is not asked for",
    (_case, split) => {
      expect(DESIGN_FORMAT.parse({ ...VALID, split }, ONE_CRITERION)).toEqual({
        kind: "read",
        design: VALID,
      });
    },
  );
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
    expect(parseStoredDesign(JSON.stringify(VALID))).toEqual(VALID);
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
        split: { children: [withExtra], noSplitReason: "" },
      }),
    );

    expect([Object.keys(stored), stored.split]).toEqual([
      ["summary", "approach", "files", "openQuestions", "split"],
      SPLIT,
    ]);
  });

  test("writes the four fields only", () => {
    const withExtra = { ...VALID, extra: 1 };

    expect(Object.keys(JSON.parse(stringifyDesign(withExtra)))).toEqual([
      "summary",
      "approach",
      "files",
      "openQuestions",
    ]);
  });
});
