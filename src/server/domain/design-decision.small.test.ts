import { describe, expect, test } from "bun:test";

import {
  decisionText,
  DESIGN_DECISION_LIMITS,
  type DesignDecision,
  readDecision,
} from "@/server/domain/design-decision";

const DECISION: DesignDecision = {
  irreversible: ["The old notes are deleted."],
  personSteps: [
    { at: "before_merge", text: "Export the notes." },
    { at: "after_merge", text: "Turn it on." },
  ],
  notDoing: ["A search over the comments"],
  alternatives: [{ option: "A new page", reason: "One more click" }],
};
const EMPTY: DesignDecision = {
  irreversible: [],
  personSteps: [],
  notDoing: [],
  alternatives: [],
};

const LONG = "a".repeat(DESIGN_DECISION_LIMITS.text + 1);
const step = (text: string) => ({ at: "after_merge", text }) as const;
const option = (text: string) => ({ option: text, reason: text });
const times = <T>(count: number, item: T): T[] =>
  Array.from({ length: count }, () => item);

describe("readDecision", () => {
  test("keeps a decision that fits the limits", () => {
    expect(readDecision(DECISION)).toEqual({
      decision: DECISION,
      exceeded: [],
    });
  });

  test("makes every text one line, and drops the items without words", () => {
    expect(
      readDecision({
        irreversible: ["The notes\nare deleted.", " "],
        personSteps: [step("Turn\nit on."), step("\n")],
        notDoing: ["", "A\nsearch"],
        alternatives: [
          option("A\npage"),
          { option: "A tab", reason: " " },
          { option: "", reason: "One more click" },
        ],
      }).decision,
    ).toEqual({
      irreversible: ["The notes are deleted."],
      personSteps: [step("Turn it on.")],
      notDoing: ["A search"],
      alternatives: [option("A page")],
    });
  });

  test.each<[keyof DesignDecision, DesignDecision]>([
    ["irreversible", { ...EMPTY, irreversible: ["Short", LONG] }],
    ["personSteps", { ...EMPTY, personSteps: [step("Short"), step(LONG)] }],
    ["notDoing", { ...EMPTY, notDoing: ["Short", LONG] }],
    [
      "alternatives",
      {
        ...EMPTY,
        alternatives: [option("Short"), { option: LONG, reason: "Short" }],
      },
    ],
  ])("names the place of a text of `%s` over its limit", (field, draft) => {
    expect(readDecision(draft).exceeded).toEqual([
      { field, limit: DESIGN_DECISION_LIMITS.text, position: 2 },
    ]);
  });

  test("names an option once when its reason is too long, too", () => {
    expect(
      readDecision({ ...EMPTY, alternatives: [option(LONG)] }).exceeded,
    ).toEqual([
      {
        field: "alternatives",
        limit: DESIGN_DECISION_LIMITS.text,
        position: 1,
      },
    ]);
  });

  test.each<[keyof DesignDecision, DesignDecision]>([
    [
      "irreversible",
      {
        ...EMPTY,
        irreversible: times(DESIGN_DECISION_LIMITS.irreversible + 1, "Text"),
      },
    ],
    [
      "personSteps",
      {
        ...EMPTY,
        personSteps: times(DESIGN_DECISION_LIMITS.personSteps + 1, step("Do")),
      },
    ],
    [
      "notDoing",
      {
        ...EMPTY,
        notDoing: times(DESIGN_DECISION_LIMITS.notDoing + 1, "Text"),
      },
    ],
    [
      "alternatives",
      {
        ...EMPTY,
        alternatives: times(
          DESIGN_DECISION_LIMITS.alternatives + 1,
          option("Text"),
        ),
      },
    ],
  ])(
    "names the limit of the count of `%s`, without a place",
    (field, draft) => {
      expect(readDecision(draft).exceeded).toEqual([
        { field, limit: DESIGN_DECISION_LIMITS[field] },
      ]);
    },
  );
});

describe("decisionText", () => {
  test("puts a heading on every list, and says when a person acts", () => {
    expect(decisionText(DECISION)).toBe(
      [
        "# 取り返しがつかないこと\n\n- The old notes are deleted.",
        "# 承認した後に、人がすること\n\n- マージの前: Export the notes.\n- マージの後: Turn it on.",
        "# やらないこと\n\n- A search over the comments",
        "# 採らなかった案\n\n- A new page: One more click",
      ].join("\n\n"),
    );
  });

  test("is empty when nothing is written", () => {
    expect(decisionText(EMPTY)).toBe("");
  });
});
