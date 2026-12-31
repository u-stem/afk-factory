import { describe, expect, test } from "bun:test";

import type {
  DecidedObjection,
  ObjectionDraft,
} from "@/server/domain/design-refutation";
import { DESIGN_SECTION_KINDS } from "@/server/domain/design-sections";
import { satisfiesJsonSchema } from "@/server/infrastructure/agent-json-schema.test-support";
import {
  DESIGN_REFUTATION_FORMAT,
  parseStoredDropped,
  parseStoredObjections,
} from "@/server/infrastructure/design-refutation-format";

const { objections, answers } = DESIGN_REFUTATION_FORMAT;

const OBJECTION = {
  label: "must",
  about: "approach",
  title: "The filter drops the tags",
  body: "A tag never matches.",
  evidence: ["src/list.ts:12"],
} satisfies ObjectionDraft;
const ANSWER = {
  number: 1,
  status: "fixed",
  reason: "Match the tags too.",
} as const;
const DESIGN = {
  summary: "Add a search box",
  approach: "Filter the list.",
  files: ["src/list.ts"],
  openQuestions: [],
  split: { children: [], noSplitReason: "Small." },
  impact: "None.",
  sections: [],
  notApplicable: DESIGN_SECTION_KINDS,
  decision: {
    irreversible: [],
    personSteps: [],
    notDoing: [],
    alternatives: [],
  },
};

describe("the shape of the objections", () => {
  test("accepts an answer that fits the schema", () => {
    const value = { objections: [OBJECTION] };

    expect([
      satisfiesJsonSchema(objections.jsonSchema, value),
      objections.parse(value),
    ]).toEqual([true, value.objections]);
  });

  test.each([
    ["a question", { ...OBJECTION, label: "q" }],
    ["an unknown subject", { ...OBJECTION, about: "summary" }],
    ["evidence that is not a list", { ...OBJECTION, evidence: "src/a.ts:1" }],
  ])("refuses %s", (_name, objection) => {
    expect(objections.parse({ objections: [objection] })).toBeUndefined();
  });
});

describe("the shape of the answers", () => {
  test.each([
    ["with a design", DESIGN],
    ["without a design", null],
  ])("accepts answers %s", (_name, design) => {
    const value = { answers: [ANSWER], design };

    expect([
      satisfiesJsonSchema(answers.jsonSchema, value),
      answers.parse(value),
    ]).toEqual([true, value]);
  });

  test("leaves a design that breaks the shape to the design format", () => {
    expect(
      answers.parse({ answers: [], design: { summary: 1 } })?.design,
    ).toEqual({ summary: 1 });
  });

  test("takes a design that is left out as no design", () => {
    expect(answers.parse({ answers: [] })?.design).toBeNull();
  });

  test("refuses an unknown answer", () => {
    expect(
      answers.parse({
        answers: [{ ...ANSWER, status: "answered" }],
        design: null,
      }),
    ).toBeUndefined();
  });
});

describe("parseStoredObjections", () => {
  const STORED: readonly DecidedObjection[] = [
    {
      label: "must",
      about: "flow",
      title: "The filter drops the tags",
      body: "A tag never matches.",
      evidence: [
        { kind: "code", path: "src/list.ts", line: null },
        { kind: "criterion", number: 1 },
        { kind: "constraint", number: 2 },
      ],
      answer: { status: "declined", reason: "Tags are out of scope." },
    },
  ];

  test("reads back what was stored", () => {
    expect(parseStoredObjections(JSON.stringify(STORED))).toEqual(STORED);
  });

  test.each([
    ["no value", null],
    ["a text that is no JSON", "{"],
    ["another shape", "[{}]"],
  ])("reads nothing from %s", (_name, text) => {
    expect(parseStoredObjections(text)).toBeUndefined();
  });
});

describe("parseStoredDropped", () => {
  test("reads back what was stored", () => {
    const stored = [
      { label: "nits", title: "a", reason: "over_count" },
    ] as const;

    expect(parseStoredDropped(JSON.stringify(stored))).toEqual(stored);
  });
});
