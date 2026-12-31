import { describe, expect, test } from "bun:test";

import {
  currentOverview,
  type OverviewDraft,
  readOverview,
} from "@/server/domain/design-overview";
import type { OverviewBlock } from "@/server/domain/overview";

const mark = (text: string) => ({ text, tone: "plain" }) as const;

const TAGS: OverviewBlock = {
  kind: "tags",
  title: "Not covered",
  items: [mark("Login")],
};

const draft = (...blocks: readonly OverviewBlock[]) => ({
  headline: "It retries by itself.",
  before: "It stops.",
  after: "It retries.",
  blocks,
  questions: [],
});

const NONE = { requirements: [], design: [] };

// 点のない設計の図解として、記録する形。
const recorded = (overview: ReturnType<typeof draft>) => ({
  ...overview,
  requirementPoints: [],
});

// 部品を1つだけ持つ答えを読む。
const read = (block: OverviewBlock) =>
  readOverview(draft(block), NONE)?.blocks[0];

describe("readOverview", () => {
  test("keeps an answer whose fields are all filled", () => {
    const flow: OverviewBlock = {
      kind: "flow",
      title: "Flow",
      trunk: [mark("Failure")],
      branches: [
        {
          when: mark("Network"),
          action: "Try again",
          note: "Twice at most",
          result: mark("Goes on"),
        },
      ],
    };

    const steps: OverviewBlock = {
      kind: "steps",
      title: "Order",
      items: [
        { text: "Type a name", note: null },
        { text: "Filter", note: "At once" },
      ],
    };
    const numbers: OverviewBlock = {
      kind: "numbers",
      title: "Limits",
      items: [{ value: "2 times", note: "In one run" }],
    };
    const full = draft(flow, steps, numbers, TAGS);

    expect(readOverview(full, NONE)).toEqual(recorded(full));
  });

  test("reads nothing from an answer out of shape", () => {
    expect(readOverview(undefined, NONE)).toBeUndefined();
  });

  test("goes without a headline that has no visible words", () => {
    expect(
      readOverview({ ...draft(TAGS), headline: "\u200b" }, NONE)?.headline,
    ).toBeNull();
  });

  test.each<[string, Partial<OverviewDraft>]>([
    ["what happens now", { before: " " }],
    ["what happens after", { after: "\u200b" }],
    ["any part", { blocks: [] }],
  ])("reads nothing from an answer without %s", (_name, empty) => {
    expect(readOverview({ ...draft(TAGS), ...empty }, NONE)).toBeUndefined();
  });

  test("writes a text over several lines in one line, without hidden characters", () => {
    expect(
      readOverview({ ...draft(TAGS), before: "It\nstops\u202e." }, NONE)
        ?.before,
    ).toBe("It stops.");
  });

  test.each<[string, OverviewBlock]>([
    ["flow", { kind: "flow", title: "Flow", trunk: [mark(" ")], branches: [] }],
    [
      "steps",
      { kind: "steps", title: "Order", items: [{ text: " ", note: "n" }] },
    ],
    [
      "numbers",
      { kind: "numbers", title: "Limits", items: [{ value: " ", note: "n" }] },
    ],
    ["tags", { kind: "tags", title: "Not covered", items: [mark(" ")] }],
    [
      "table",
      { kind: "table", title: "Cases", head: ["A", "B"], rows: [[mark("1")]] },
    ],
    ["diagram", { kind: "diagram", title: "Parts", source: "\n" }],
  ])("drops a part of the kind %s without content", (_kind, block) => {
    expect(readOverview(draft(TAGS, block), NONE)).toEqual(
      recorded(draft(TAGS)),
    );
  });

  test("drops the rows of a table that do not fit its head", () => {
    expect(
      read({
        kind: "table",
        title: "Cases",
        head: ["Case", "Result"],
        rows: [[mark("1")], [mark("2"), mark("ok")]],
      }),
    ).toMatchObject({ rows: [[mark("2"), mark("ok")]] });
  });

  test("drops the branches without a case or an action", () => {
    const branch = { note: null, result: null } as const;

    expect(
      read({
        kind: "flow",
        title: "Flow",
        trunk: [mark("Start")],
        branches: [
          { ...branch, when: mark(" "), action: "Stop" },
          { ...branch, when: mark("Empty"), action: " " },
          { ...branch, when: mark("Full"), action: "Go on" },
        ],
      }),
    ).toMatchObject({ branches: [{ when: mark("Full") }] });
  });

  test("reads an empty note and an empty result as none", () => {
    expect(
      read({
        kind: "flow",
        title: "Flow",
        trunk: [mark("Start")],
        branches: [
          { when: mark("Full"), action: "Go on", note: " ", result: mark(" ") },
        ],
      }),
    ).toMatchObject({ branches: [{ note: null, result: null }] });
  });

  test("drops the row of a table that has an empty cell", () => {
    expect(
      read({
        kind: "table",
        title: "Cases",
        head: ["Case", "Result"],
        rows: [
          [mark("1"), mark(" ")],
          [mark("2"), mark("ok")],
        ],
      }),
    ).toMatchObject({ rows: [[mark("2"), mark("ok")]] });
  });

  test("takes the hidden characters out of the source of a diagram", () => {
    expect(
      read({
        kind: "diagram",
        title: "Parts",
        source: "flowchart LR\n  a\u202e --> b",
      }),
    ).toMatchObject({ source: "flowchart LR\n  a --> b" });
  });

  test("keeps the source of a diagram over its lines", () => {
    const diagram: OverviewBlock = {
      kind: "diagram",
      title: "Parts",
      source: "flowchart LR\n  a --> b",
    };

    expect(read(diagram)).toEqual(diagram);
  });
});

describe("the questions of readOverview", () => {
  const OPEN = {
    requirements: ["Which licence?"],
    design: ["The licence?", "Who?"],
  };
  const ASKED: OverviewDraft["questions"][number] = {
    text: "Which licence is it?",
    options: ["MIT", "Apache-2.0"],
    recommended: 1,
    reason: "It asks little.",
    points: [1, 2],
    when: null,
    redoOptions: [],
  };
  const questionsOf = (...questions: OverviewDraft["questions"][number][]) =>
    readOverview({ ...draft(TAGS), questions }, OPEN)?.questions;

  test("hold the points that they were made of, instead of their numbers", () => {
    expect(questionsOf(ASKED)).toEqual([
      { ...ASKED, when: null, points: ["Which licence?", "The licence?"] },
    ]);
  });

  test.each<[string, Partial<typeof ASKED>]>([
    ["without a text", { text: " " }],
    ["made of no point that was passed", { points: [0, 4] }],
  ])("leave out a question %s", (_name, changed) => {
    expect(questionsOf({ ...ASKED, ...changed })).toEqual([]);
  });

  test.each([0, 3])(
    "recommend nothing when the option %i does not exist",
    (recommended) => {
      expect(
        questionsOf({ ...ASKED, recommended })?.[0]?.recommended,
      ).toBeNull();
    },
  );

  test("are answered in words when an option is blank, because the numbers would shift", () => {
    expect(
      questionsOf({ ...ASKED, options: [" ", "MIT"], recommended: 2 }),
    ).toMatchObject([{ options: [], recommended: null }]);
  });

  test.each<[string, (typeof ASKED)["when"], string | null]>([
    [
      "an option of an earlier question",
      { question: 1, option: 2 },
      "Apache-2.0",
    ],
    ["an option that does not exist", { question: 1, option: 3 }, null],
    ["a question that was dropped", { question: 2, option: 1 }, null],
    ["itself", { question: 3, option: 1 }, null],
    ["a later question", { question: 4, option: 1 }, null],
  ])("that depend on %s are read as %j", (_name, when, option) => {
    const dropped = { ...ASKED, points: [9] };
    const dependent = { ...ASKED, text: "Which year?", when };
    const later = { ...ASKED, text: "Who?", points: [3] };

    expect(
      questionsOf(ASKED, dropped, dependent, later)?.[1]?.when ?? null,
    ).toEqual(
      option === null ? null : { question: "Which licence is it?", option },
    );
  });

  test("are always asked when they depend on a second question of the same words", () => {
    const dependent = {
      ...ASKED,
      text: "Which year?",
      when: { question: 2, option: 1 },
    };

    expect(questionsOf(ASKED, ASKED, dependent)?.[2]?.when).toBeNull();
  });

  test("need a new design only for an option that exists and is not recommended", () => {
    expect(
      questionsOf({ ...ASKED, redoOptions: [1, 2, 3] })?.[0]?.redoOptions,
    ).toEqual([2]);
  });
});

describe("currentOverview", () => {
  const asked = (text: string, ...points: readonly string[]) => ({
    text,
    options: [],
    recommended: null,
    reason: "",
    points,
    when: null,
    redoOptions: [],
  });
  const overview = {
    ...draft(TAGS),
    questions: [
      asked("Licence?", "Which licence?", "The licence of the mockup?"),
      asked("Colour?", "Which colour?"),
      asked("Who?", "Who reads it?"),
    ],
    requirementPoints: ["Who reads it?"],
  };
  const { requirementPoints: _points, ...shown } = overview;

  test("keeps every question while the design has all its points", () => {
    expect(
      currentOverview(overview, [
        "Which licence?",
        "The licence of the mockup?",
        "Which colour?",
      ]),
    ).toEqual(shown);
  });

  test("drops the points that a new mockup took away, and a question without any", () => {
    expect(currentOverview(overview, ["Which licence?"]).questions).toEqual([
      asked("Licence?", "Which licence?"),
      asked("Who?", "Who reads it?"),
    ]);
  });
});
