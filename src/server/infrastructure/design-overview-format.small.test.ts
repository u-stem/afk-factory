import { describe, expect, test } from "bun:test";

import { expectForAll } from "@tools/test-support/property.test-support";
import {
  array,
  constant,
  constantFrom,
  oneof,
  option,
  record,
} from "fast-check";

import { readOverview } from "@/server/domain/design-overview";
import { OVERVIEW_SIZES, OVERVIEW_TONES } from "@/server/domain/overview";
import {
  DESIGN_OVERVIEW_FORMAT,
  parseStoredOverview,
} from "@/server/infrastructure/design-overview-format";

const OVERVIEW = {
  headline: "It retries by itself.",
  before: "It stops.",
  after: "It retries.",
  blocks: [
    {
      kind: "tags",
      title: "Not covered",
      items: [{ text: "Login", tone: "plain" }],
    },
  ],
  questions: [
    {
      text: "Which licence?",
      options: ["MIT"],
      recommended: 1,
      reason: "It asks little.",
      points: [1],
      when: null,
      redoOptions: [],
    },
  ],
};

const STORED = {
  ...OVERVIEW,
  questions: [{ ...OVERVIEW.questions[0], points: ["The licence?"] }],
  requirementPoints: ["The licence?"],
};

describe("DESIGN_OVERVIEW_FORMAT", () => {
  test("reads an answer in the shape", () => {
    expect<unknown>(DESIGN_OVERVIEW_FORMAT.parse(OVERVIEW)).toEqual(OVERVIEW);
  });

  test.each<[string, unknown]>([
    ["without the parts", { ...OVERVIEW, blocks: undefined }],
    ["with an unknown field", { ...OVERVIEW, extra: 1 }],
    [
      "with a sentence that is too long",
      { ...OVERVIEW, before: "a".repeat(OVERVIEW_SIZES.change + 1) },
    ],
    [
      "with too many parts",
      {
        ...OVERVIEW,
        blocks: Array.from(
          { length: OVERVIEW_SIZES.blocks + 1 },
          () => OVERVIEW.blocks[0],
        ),
      },
    ],
  ])("refuses an answer %s", (_name, value) => {
    expect(DESIGN_OVERVIEW_FORMAT.parse(value)).toBeUndefined();
  });

  test("asks for the kinds of parts in its schema", () => {
    expect(DESIGN_OVERVIEW_FORMAT.jsonSchema).toContain('"const":"flow"');
  });
});

describe("parseStoredOverview", () => {
  test("reads back a stored overview", () => {
    expect<unknown>(parseStoredOverview(JSON.stringify(STORED))).toEqual(
      STORED,
    );
  });

  test("reads an overview stored before the questions as one without them", () => {
    const {
      headline: _headline,
      questions: _questions,
      requirementPoints: _points,
      ...earlier
    } = STORED;

    expect<unknown>(parseStoredOverview(JSON.stringify(earlier))).toEqual({
      ...earlier,
      headline: null,
      questions: [],
      requirementPoints: [],
    });
  });

  test("reads a question stored before the conditions as one that is always asked", () => {
    const earlier = JSON.stringify(STORED).replace(
      ',"when":null,"redoOptions":[]',
      "",
    );

    expect<unknown>(parseStoredOverview(earlier)).toEqual(STORED);
  });

  test.each<[string, string | null]>([
    ["no value", null],
    ["a text that is not JSON", "{"],
    ["another shape", "[]"],
  ])("reads nothing from %s", (_name, text) => {
    expect(parseStoredOverview(text)).toBeUndefined();
  });

  // 空白だけの文は、頼む形を通るが、1行に整えると空になる。
  const text = constantFrom("Login", " ", "\u200b", "a\nb");
  const note = option(text);
  const mark = record({ text, tone: constantFrom(...OVERVIEW_TONES) });
  const list = <T>(item: Parameters<typeof array<T>>[0], minLength: number) =>
    array(item, { minLength, maxLength: 3 });
  const branch = record({
    when: mark,
    action: text,
    note,
    result: option(mark),
  });
  const block = oneof(
    record({
      kind: constant("flow"),
      title: text,
      trunk: list(mark, 1),
      branches: list(branch, 0),
    }),
    record({
      kind: constant("steps"),
      title: text,
      items: list(record({ text, note }), 2),
    }),
    record({
      kind: constant("numbers"),
      title: text,
      items: list(record({ value: text, note: text }), 1),
    }),
    record({ kind: constant("tags"), title: text, items: list(mark, 1) }),
    record({
      kind: constant("table"),
      title: text,
      head: list(text, 2),
      rows: list(list(mark, 2), 1),
    }),
    record({ kind: constant("diagram"), title: text, source: text }),
  );

  const OPEN = { requirements: ["The licence?"], design: [] };
  const question = record({
    text,
    options: list(text, 0),
    recommended: option(constantFrom(0, 1, 2)),
    reason: text,
    points: constantFrom([1], [2]),
    when: option(
      record({
        question: constantFrom(0, 1, 2),
        option: constantFrom(0, 1, 2),
      }),
    ),
    redoOptions: constantFrom([], [1], [0, 2]),
  });

  test("reads back every overview that was kept from an answer", async () => {
    await expectForAll(
      record({
        headline: text,
        before: text,
        after: text,
        blocks: list(block, 1),
        questions: list(question, 0),
      }),
      (answer) => {
        const kept = readOverview(DESIGN_OVERVIEW_FORMAT.parse(answer), OPEN);
        return (
          kept === undefined ||
          Bun.deepEquals(parseStoredOverview(JSON.stringify(kept)), kept)
        );
      },
    );
  });
});
