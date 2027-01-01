import { describe, expect, test } from "bun:test";

import { expectForAll } from "@tools/test-support/property.test-support";
import {
  array,
  boolean,
  constant,
  constantFrom,
  oneof,
  option,
  record,
} from "fast-check";

import {
  DESIGN_DECISION_LIMITS,
  TURN_TIMINGS,
} from "@/server/domain/design-decision";
import {
  DESIGN_OVERVIEW_SIZES,
  FILE_CHANGES,
  readOverview,
} from "@/server/domain/design-overview";
import { FLOW_ACTORS } from "@/server/domain/overview-figure";
import {
  DESIGN_OVERVIEW_FORMAT,
  parseStoredOverview,
} from "@/server/infrastructure/design-overview-format";

const ANSWER = {
  headline: "It retries by itself",
  reason: null,
  irreversible: [],
  change: {
    text: "Now it stops. After this it retries",
    figure: {
      kind: "table",
      title: "The cases",
      omits: false,
      head: ["Case", "Result"],
      rows: [{ cells: ["Empty", "Nothing"], added: true }],
    },
  },
  cautions: ["It costs up to 1 dollar"],
  rollback: null,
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
  yourTurn: [{ at: "after_merge", text: "Turn it on" }],
  notDoing: [],
  alternatives: [],
};

const STORED = {
  ...ANSWER,
  questions: [{ ...ANSWER.questions[0], points: ["The licence?"] }],
  requirementPoints: ["The licence?"],
};

const long = (asked: number) => "a".repeat(asked);

describe("DESIGN_OVERVIEW_FORMAT", () => {
  test("reads an answer in the shape", () => {
    expect<unknown>(DESIGN_OVERVIEW_FORMAT.parse(ANSWER)).toEqual(ANSWER);
  });

  test("reads an answer without a figure, which a design with a mockup is asked for", () => {
    const answer = { ...ANSWER, change: { text: ANSWER.change.text } };

    expect<unknown>(DESIGN_OVERVIEW_FORMAT.parse(answer)).toEqual(answer);
  });

  test("reads a sentence that is a little longer than it was asked for", () => {
    const headline = long(DESIGN_OVERVIEW_SIZES.headline * 1.5);

    expect(DESIGN_OVERVIEW_FORMAT.parse({ ...ANSWER, headline })).toMatchObject(
      { headline },
    );
  });

  test.each<[string, unknown]>([
    ["without what changes", { ...ANSWER, change: undefined }],
    ["with an unknown field", { ...ANSWER, extra: 1 }],
    [
      "with a sentence that is far too long",
      { ...ANSWER, headline: long(DESIGN_OVERVIEW_SIZES.headline * 1.5 + 1) },
    ],
    [
      "with too many cautions",
      {
        ...ANSWER,
        cautions: Array.from(
          { length: DESIGN_OVERVIEW_SIZES.cautions + 1 },
          () => "It costs",
        ),
      },
    ],
  ])("refuses an answer %s", (_name, value) => {
    expect(DESIGN_OVERVIEW_FORMAT.parse(value)).toBeUndefined();
  });

  test.each([
    ["jsonSchema", true],
    ["jsonSchemaWithMockup", false],
  ] as const)("asks for a figure in %s: %p", (schema, asks) => {
    expect(DESIGN_OVERVIEW_FORMAT[schema].includes('"figure"')).toBe(asks);
  });
});

describe("parseStoredOverview", () => {
  test("reads back a stored overview", () => {
    expect<unknown>(parseStoredOverview(JSON.stringify(STORED))).toEqual(
      STORED,
    );
  });

  test.each<[string, string | null]>([
    ["no value", null],
    ["a text that is not JSON", "{"],
    ["another shape", "[]"],
    [
      "an overview of the shape before this one",
      JSON.stringify({ before: "It stops.", after: "It retries.", blocks: [] }),
    ],
  ])("reads nothing from %s", (_name, text) => {
    expect(parseStoredOverview(text)).toBeUndefined();
  });

  // 空白だけの文は、頼む形を通るが、1行に整えると空になる。
  const text = constantFrom("Login", " ", "\u200b", "`", "a\nb");
  const list = <T>(item: Parameters<typeof array<T>>[0], minLength = 0) =>
    array(item, { minLength, maxLength: 2 });
  const drawn = { title: text, omits: boolean() };
  const figure = oneof(
    record({
      ...drawn,
      kind: constant("sample"),
      lines: list(record({ text, added: boolean() }), 1),
    }),
    record({
      ...drawn,
      kind: constant("files"),
      items: list(
        record({
          path: text,
          change: constantFrom(...FILE_CHANGES),
          note: text,
        }),
        1,
      ),
    }),
    record({
      ...drawn,
      kind: constant("flow"),
      trunk: list(
        record({ text, by: constantFrom(...FLOW_ACTORS), added: boolean() }),
        1,
      ),
      branches: list(record({ when: text, action: text })),
    }),
    record({
      ...drawn,
      kind: constant("table"),
      head: list(text, 2),
      rows: list(record({ cells: list(text, 2), added: boolean() }), 1),
    }),
  );
  const question = record({
    text,
    options: list(text),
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
  const answers = record({
    headline: text,
    reason: option(text),
    irreversible: list(text),
    change: record({ text, figure: option(figure) }),
    cautions: list(text),
    rollback: option(text),
    questions: list(question),
    yourTurn: list(record({ at: constantFrom(...TURN_TIMINGS), text })),
    notDoing: list(text),
    alternatives: list(record({ option: text, reason: text })),
  });

  test("reads back the long words of a design, which take the place of what the answer lost", () => {
    const kept = readOverview(
      DESIGN_OVERVIEW_FORMAT.parse({ ...ANSWER, yourTurn: [] }),
      { requirements: [], design: [] },
      {
        text: "",
        files: [],
        decision: {
          irreversible: [long(DESIGN_DECISION_LIMITS.text)],
          personSteps: [
            { at: "after_merge", text: long(DESIGN_DECISION_LIMITS.text) },
          ],
          notDoing: [],
          alternatives: [],
        },
      },
    );

    expect(parseStoredOverview(JSON.stringify(kept))).toEqual(kept);
  });

  test("reads back every overview that was kept from an answer", async () => {
    await expectForAll(answers, (answer) => {
      const kept = readOverview(
        DESIGN_OVERVIEW_FORMAT.parse(answer),
        { requirements: ["The licence?"], design: [] },
        { text: "Login\na b\nLogin\na b", files: ["Login"] },
      );
      return (
        kept === undefined ||
        Bun.deepEquals(parseStoredOverview(JSON.stringify(kept)), kept)
      );
    });
  });
});
