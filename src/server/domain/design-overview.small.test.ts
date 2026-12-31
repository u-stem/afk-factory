import { describe, expect, test } from "bun:test";

import {
  DESIGN_DECISION_LIMITS,
  type DesignDecision,
} from "@/server/domain/design-decision";
import {
  currentOverview,
  DESIGN_OVERVIEW_SIZES,
  type DesignFigure,
  type DesignSource,
  type OverviewDraft,
  readOverview,
  type RecordedOverview,
} from "@/server/domain/design-overview";

const SOURCE: DesignSource = {
  text: [
    "The command prints:",
    "",
    "```",
    "name   count",
    "tries  2",
    "total  5",
    "```",
    "",
    "`docs/new.md` is new, and ./setup.sh is run in templates/.",
    "```",
    "name   count",
    "tries  9",
    "```",
  ].join("\n"),
  files: ["LICENSE"],
};

const FLOW: DesignFigure = {
  kind: "flow",
  title: "After a failure",
  omits: false,
  trunk: [
    { text: "It fails", by: "app", added: false },
    { text: "It tries again", by: "app", added: true },
  ],
  branches: [{ when: "It fails twice", action: "Tell the person" }],
};

const FILES: DesignFigure = {
  kind: "files",
  title: "The files",
  omits: true,
  items: [
    { path: "LICENSE", change: "added", note: "The terms" },
    { path: "docs/new.md", change: "changed", note: "The guide" },
  ],
};

const SAMPLE: DesignFigure = {
  kind: "sample",
  title: "What it prints",
  // 設計の見本の、真ん中の行を省いている。
  omits: true,
  lines: [
    { text: "name  count", added: false },
    { text: "total   5", added: true },
  ],
};

const TABLE: DesignFigure = {
  kind: "table",
  title: "The cases",
  omits: false,
  head: ["Case", "Result"],
  rows: [{ cells: ["Empty", "Nothing"], added: true }],
};

const ANSWER: OverviewDraft = {
  headline: "It retries by itself",
  reason: "A person has to press the button at night",
  irreversible: ["The old records are gone"],
  change: { text: "Now it stops. After this it retries", figure: FLOW },
  cautions: ["It costs up to 1 dollar"],
  rollback: "The new records cannot be read",
  questions: [],
  yourTurn: [
    { at: "before_merge", text: "Check the name" },
    { at: "after_merge", text: "Turn it on" },
  ],
  notDoing: ["It does not retry the review"],
  alternatives: [{ option: "Retry forever", reason: "It costs too much" }],
};

const NONE = { requirements: [], design: [] };

const RECORDED: RecordedOverview = {
  ...ANSWER,
  change: { text: ANSWER.change.text, figure: FLOW },
  questions: [],
  requirementPoints: [],
};

const read = (changed: Partial<OverviewDraft> = {}) =>
  readOverview({ ...ANSWER, ...changed }, NONE, SOURCE);

const readFigure = (figure: DesignFigure) =>
  read({ change: { text: "It changes", figure } })?.change.figure;

describe("readOverview", () => {
  test("keeps an answer whose fields are all filled", () => {
    expect(read()).toEqual(RECORDED);
  });

  test("reads nothing from an answer out of shape", () => {
    expect(readOverview(undefined, NONE, SOURCE)).toBeUndefined();
  });

  test.each<[string, Partial<OverviewDraft>]>([
    ["a headline", { headline: "\u200b" }],
    ["what changes", { change: { text: " ", figure: FLOW } }],
  ])("reads nothing from an answer without %s", (_name, empty) => {
    expect(read(empty)).toBeUndefined();
  });

  test("writes a text over several lines in one line, without hidden characters and marks of code", () => {
    expect(read({ headline: "It\nretries\u202e `npm test`" })?.headline).toBe(
      "It retries npm test",
    );
  });

  test("drops every item that has no visible words", () => {
    expect(
      read({
        reason: " ",
        irreversible: ["\u200b"],
        cautions: [" ", "It costs"],
        rollback: "``",
        yourTurn: [{ at: "before_merge", text: " " }],
        notDoing: [""],
        alternatives: [
          { option: " ", reason: "It costs" },
          { option: "Retry forever", reason: " " },
        ],
      }),
    ).toEqual({
      ...RECORDED,
      reason: null,
      irreversible: [],
      cautions: ["It costs"],
      rollback: null,
      yourTurn: [],
      notDoing: [],
      alternatives: [],
    });
  });

  test.each([undefined, null])(
    "has no figure when the answer has none (%p)",
    (figure) => {
      expect(
        read({ change: { text: "It changes", figure } })?.change.figure,
      ).toBeNull();
    },
  );
});

describe("readOverview beside the decision of the design", () => {
  const decision: DesignDecision = {
    irreversible: ["The records of `old` are gone", "The mail is sent"],
    personSteps: [
      { at: "before_merge", text: "Check the name of the bucket" },
      { at: "before_merge", text: "Write the key" },
      { at: "after_merge", text: "Turn it on" },
    ],
    notDoing: ["It does not retry the review", "It does not retry the audit"],
    alternatives: [],
  };
  const beside = (changed: Partial<OverviewDraft>) =>
    readOverview({ ...ANSWER, ...changed }, NONE, { ...SOURCE, decision });

  test("shows what cannot be undone as the design wrote it, when the answer lost one", () => {
    expect(beside({})?.irreversible).toEqual([
      "The records of old are gone",
      "The mail is sent",
    ]);
  });

  test("shows what a person must do as the design wrote it, when the answer lost one", () => {
    expect(beside({})?.yourTurn).toEqual(decision.personSteps);
  });

  test("keeps the short words of an answer that lost nothing", () => {
    const irreversible = ["The records go", "The mail goes"];

    expect(beside({ irreversible })?.irreversible).toEqual(irreversible);
  });

  test.each(["irreversible", "yourTurn"] as const)(
    "has room for as many items as a design may write (%s)",
    (field) => {
      const written = field === "yourTurn" ? "personSteps" : field;

      expect(DESIGN_OVERVIEW_SIZES[field]).toBeGreaterThanOrEqual(
        DESIGN_DECISION_LIMITS[written],
      );
    },
  );

  test("lets the answer choose from what is left out", () => {
    expect(beside({})?.notDoing).toEqual(["It does not retry the review"]);
  });
});

describe("the figure of readOverview", () => {
  test.each([
    ["flow", FLOW],
    ["files", FILES],
    ["sample", SAMPLE],
    ["table", TABLE],
  ])("is kept when it is a %s that fits the design", (_kind, figure) => {
    expect(readFigure(figure)).toEqual(figure);
  });

  test.each<[string, DesignFigure]>([
    ["has no title", { ...FLOW, title: " " }],
    [
      "is a flow without a step",
      { ...FLOW, trunk: [{ text: " ", by: "app", added: true }] },
    ],
    [
      "is a sample with a line that the design does not have",
      { ...SAMPLE, lines: [{ text: "total  6", added: true }] },
    ],
    [
      "is a sample whose lines are in another order than in the design",
      {
        ...SAMPLE,
        lines: [
          { text: "total  5", added: false },
          { text: "tries  2", added: false },
        ],
      },
    ],
    [
      "is a sample that joins two words of the design",
      { ...SAMPLE, lines: [{ text: "total5", added: false }] },
    ],
    [
      "is a sample of blank lines",
      { ...SAMPLE, lines: [{ text: " ", added: false }] },
    ],
    [
      "names a file that the design does not",
      {
        ...FILES,
        items: [{ path: "NOTICE", change: "added", note: "The names" }],
      },
    ],
    [
      "names a part of a file name of the design",
      {
        ...FILES,
        items: [{ path: "new.md", change: "added", note: "The guide" }],
      },
    ],
    [
      "has a file without a name",
      { ...FILES, items: [{ path: " ", change: "added", note: "The names" }] },
    ],
    [
      "has a file without a note",
      { ...FILES, items: [{ path: "LICENSE", change: "added", note: " " }] },
    ],
    ["lists no file", { ...FILES, items: [] }],
    [
      "is a table without a row that fits its head",
      { ...TABLE, rows: [{ cells: ["Empty"], added: false }] },
    ],
    ["is a table with a blank head", { ...TABLE, head: ["Case", " "] }],
  ])("is dropped when it %s", (_name, figure) => {
    expect(readFigure(figure)).toBeNull();
  });

  test("keeps the spaces that line up the columns of a sample", () => {
    expect(
      readFigure({
        ...SAMPLE,
        lines: [{ text: "  total     5 \n", added: true }],
      }),
    ).toMatchObject({ lines: [{ text: "  total     5" }] });
  });

  test("keeps a blank line between the lines of a sample", () => {
    const lines = [
      { text: "name  count", added: false },
      { text: "", added: false },
      { text: "tries  2", added: false },
    ];

    expect(readFigure({ ...SAMPLE, lines })).toMatchObject({ lines });
  });

  test("is marked as a part when a sample leaves out a line between two others", () => {
    expect(readFigure({ ...SAMPLE, omits: false })).toMatchObject({
      omits: true,
    });
  });

  test("is whole when a sample begins with a line that an earlier one has, too", () => {
    expect(
      readFigure({
        ...SAMPLE,
        omits: false,
        lines: [
          { text: "name  count", added: false },
          { text: "tries  9", added: false },
        ],
      }),
    ).toMatchObject({ omits: false });
  });

  test.each(["setup.sh", "templates"])(
    "may name %s, which the design writes with a slash",
    (path) => {
      const items = [{ path, change: "added", note: "New" }] as const;

      expect(readFigure({ ...FILES, items: [...items] })).toMatchObject({
        items: [...items],
      });
    },
  );

  test("is marked as a part when a step of a flow is dropped", () => {
    expect(
      readFigure({
        ...FLOW,
        trunk: [...FLOW.trunk, { text: " ", by: "app", added: false }],
      }),
    ).toMatchObject({ omits: true });
  });

  test("leaves out a branch without a case or an action, and says that it is a part", () => {
    expect(
      readFigure({
        ...FLOW,
        branches: [
          { when: " ", action: "Stop" },
          { when: "Empty", action: " " },
          { when: "Full", action: "Go on" },
        ],
      }),
    ).toMatchObject({
      omits: true,
      branches: [{ when: "Full", action: "Go on" }],
    });
  });

  test("leaves out a row with an empty cell, and says that it is a part", () => {
    expect(
      readFigure({
        ...TABLE,
        rows: [
          { cells: ["Empty", " "], added: false },
          { cells: ["Full", "Go on"], added: false },
        ],
      }),
    ).toMatchObject({ omits: true, rows: [{ cells: ["Full", "Go on"] }] });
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
    readOverview({ ...ANSWER, questions }, OPEN, SOURCE)?.questions;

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
  const overview: RecordedOverview = {
    ...RECORDED,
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
