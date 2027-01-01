import { describe, expect, test } from "bun:test";

import {
  DESIGN_SECTION_KINDS,
  DESIGN_SECTIONS,
} from "@/server/domain/design-sections";
import { GATE_DOCUMENT_NAMES as SERVER_NAMES } from "@/server/domain/gate-document";
import { childDescription } from "@/server/domain/work-item-split";
import {
  approvalHintOf,
  approvedTextOf,
  approveLabelOf,
  byDocument,
  decisionSections,
  DESIGN_SECTION_LABELS,
  DESIGN_SECTION_TITLES,
  DESIGN_SPLIT_TEXTS,
  designLine,
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENT_TEXTS,
  gateWithheldText,
  notApplicableSectionsText,
  orderedSplitChildren,
  pointsOutside,
  proposesSplit,
  QUESTION_TEXTS,
  redoNoteLabel,
  REQUIREMENTS_SECTION_LABELS,
  requirementsLine,
  splitBlockedByText,
  splitChildFactsText,
  splitCriteriaItems,
  splitCriteriaText,
} from "@/shared/gate-document-text";

describe("QUESTION_TEXTS", () => {
  test.each([
    [true, "ほか3件は、変えなければ、次のとおりに進みます。"],
    [false, "3件は、変えなければ、次のとおりに進みます。"],
  ])(
    "counts the questions that may stay as they are, after others: %j",
    (follows, text) => {
      expect(QUESTION_TEXTS.resting(3, follows)).toBe(text);
    },
  );

  test.each([
    [
      true,
      "「Build it」は、この設計ではできません。設計をやり直すと、選んだ答えも伝わります。",
    ],
    [false, "「Build it」は、この設計ではできません。"],
  ])(
    "says that the design cannot do an option, when it can be redone: %j",
    (redoable, text) => {
      expect(QUESTION_TEXTS.beyondDesign("Build it", redoable)).toBe(text);
    },
  );
});

describe("byDocument", () => {
  test.each(GATE_DOCUMENT_NAMES)("calls only the case of %s", (document) => {
    const called: string[] = [];

    byDocument(document, {
      requirements: () => called.push("requirements"),
      design: () => called.push("design"),
    });

    expect(called).toEqual([document]);
  });

  test("returns what the case returns", () => {
    expect(
      byDocument("requirements", {
        requirements: () => "one",
        design: () => 2,
      }),
    ).toBe("one");
  });
});

const SPLIT_CHILD = {
  title: "Child",
  description: "What the child does",
  criteria: [1],
  order: 1,
  dependsOn: [],
};

describe("pointsOutside", () => {
  test("leaves only the points that no question holds, answered or not", () => {
    expect(
      pointsOutside(
        ["Who? → 人の答え: 「Who?」には「us」", "Which?", "Who? Or whom?"],
        [{ points: ["Who?", "Whom?"] }, { points: ["Which?"] }],
      ),
    ).toEqual(["Who? Or whom?"]);
  });
});

describe("designLine", () => {
  const ASKED = {
    text: "Which?",
    options: [],
    recommended: null,
    reason: "",
    when: null,
    redoOptions: [],
  };

  test("names the count of the files and of the open points", () => {
    expect(designLine({ files: ["a", "b"], openQuestions: ["q"] })).toBe(
      "設計: ファイル2件、決まっていない点1件",
    );
  });

  test("counts what a person decided, and what was left without an answer", () => {
    expect(
      designLine({
        files: [],
        openQuestions: ["a", "b", "c"],
        overview: { questions: [{ ...ASKED, points: ["a", "b", "c"] }] },
        answers: [
          { question: "Which?", answer: "MIT" },
          { question: "Who?", answer: null },
        ],
      }),
    ).toBe("設計: 決めたこと1件、決まっていない点1件");
  });

  test.each([
    ["that no question held", { questions: [{ ...ASKED, points: ["a"] }] }, 1],
    ["when the overview is missing", null, 2],
  ])("counts the points %s, too", (_name, overview, open) => {
    expect(
      designLine({
        files: [],
        openQuestions: ["a → 人の答え: 「Which?」には「MIT」", "b"],
        overview,
        answers: [{ question: "Which?", answer: "MIT" }],
      }),
    ).toBe(`設計: 決めたこと1件、決まっていない点${open}件`);
  });

  test("names only the files when no point is open", () => {
    expect(designLine({ files: ["a"], openQuestions: [] })).toBe(
      "設計: ファイル1件",
    );
  });

  test("names only the open points when no file is named", () => {
    expect(designLine({ files: [], openQuestions: ["q", "r"] })).toBe(
      "設計: 決まっていない点2件",
    );
  });

  test("says that a design is recorded when there is neither", () => {
    expect(designLine({ files: [], openQuestions: [] })).toBe("設計: 記録あり");
  });

  test("does not put the text of the agent in the line", () => {
    expect(
      designLine({ files: ["SECRET/path.ts"], openQuestions: ["SECRET?"] }),
    ).not.toContain("SECRET");
  });

  test("names the count of the children first when the design splits the item", () => {
    expect(
      designLine({
        files: ["a"],
        openQuestions: [],
        split: {
          children: [SPLIT_CHILD, { ...SPLIT_CHILD, order: 2 }],
          noSplitReason: "",
        },
      }),
    ).toBe("設計: サブタスク2件に分ける案、ファイル1件");
  });

  test("does not name a split that keeps the item whole", () => {
    expect(
      designLine({
        files: [],
        openQuestions: [],
        split: { children: [], noSplitReason: "SECRET" },
      }),
    ).toBe("設計: 記録あり");
  });
});

describe("the split of a design", () => {
  const withSplit = (children: readonly (typeof SPLIT_CHILD)[]) => ({
    document: "design" as const,
    content: { split: { children, noSplitReason: "" } },
  });

  test("tells whether the design proposes children", () => {
    expect([
      proposesSplit({ split: null }),
      proposesSplit({ split: { children: [], noSplitReason: "Small" } }),
      proposesSplit({ split: { children: [SPLIT_CHILD], noSplitReason: "" } }),
    ]).toEqual([false, false, true]);
  });

  test("names the approval after splitting only when the design proposes children", () => {
    expect([
      approveLabelOf(withSplit([SPLIT_CHILD])),
      approveLabelOf(withSplit([])),
      approveLabelOf({ document: "design", content: { split: null } }),
      approveLabelOf({ document: "requirements" }),
    ]).toEqual([
      "分けて進める",
      "この設計で進める",
      "この設計で進める",
      "この要件で進める",
    ]);
  });

  test("hints the approval after splitting only when the design proposes children", () => {
    expect([
      approvalHintOf(withSplit([SPLIT_CHILD]), false),
      approvalHintOf(withSplit([]), false),
      approvalHintOf({ document: "requirements" }, false),
    ]).toEqual([
      "承認は、画面の「分けて進める」で行います",
      "承認は、画面の「この設計で進める」で行います",
      "承認は、画面の「この要件で進める」で行います",
    ]);
  });

  test("adds to the hint that a combined approval takes both documents", () => {
    expect([
      approvalHintOf(withSplit([SPLIT_CHILD]), true),
      approvalHintOf(withSplit([]), true),
    ]).toEqual([
      "承認は、画面の「分けて進める」で行います。承認すると、要件と設計の両方を承認します。",
      "承認は、画面の「この設計で進める」で行います。承認すると、要件と設計の両方を承認します。",
    ]);
  });

  test("names the criteria in order, once each", () => {
    expect(splitCriteriaText([5, 1, 4, 1])).toBe("要件 1、4、5");
  });

  test("finds the text of the criteria in the order of the numbers, once each", () => {
    expect(splitCriteriaItems([3, 1, 3], ["a", "b", "c"])).toEqual([
      { number: 1, text: "a" },
      { number: 3, text: "c" },
    ]);
  });

  test("leaves out a number without a criterion", () => {
    expect(splitCriteriaItems([0, 2, 3], ["a", "b"])).toEqual([
      { number: 2, text: "b" },
    ]);
  });

  test("pairs the numbers with the criteria as the server does in the item of the child, whatever the order", () => {
    const acceptanceCriteria = ["a", "b", "c"];
    const criteria = [3, 1, 4];
    const description = childDescription({
      child: { description: "", criteria },
      acceptanceCriteria,
    });

    const lines = description.split("\n");

    expect(lines).toContain(`## ${DESIGN_SPLIT_TEXTS.criteria}`);
    expect(lines.filter((line) => line.startsWith("- （")).toSorted()).toEqual(
      splitCriteriaItems(criteria, acceptanceCriteria).map(
        ({ number, text }) => `- （${number}）${text}`,
      ),
    );
  });

  test("names the children that block a child in order, once each", () => {
    expect([splitBlockedByText([2, 1, 2]), splitBlockedByText([])]).toEqual([
      "ブロック元: 1番目、2番目",
      undefined,
    ]);
  });

  test.each([
    [
      "with everything",
      {
        criteria: [2, 3],
        dependsOn: [1],
        sections: ["data", "test"] as const,
      },
      "要件 2、3 · ブロック元: 1番目 · 節 データ、テスト",
    ],
    [
      "without a blocker or a section",
      { criteria: [1], dependsOn: [], sections: [] },
      "要件 1",
    ],
    [
      "of a split stored before the sections",
      { criteria: [1], dependsOn: [] },
      "要件 1",
    ],
  ])("tells the facts of a child %s", (_case, child, text) => {
    expect(splitChildFactsText(child)).toBe(text);
  });

  test("orders the children by their order", () => {
    expect(
      orderedSplitChildren({
        children: [
          { ...SPLIT_CHILD, order: 2 },
          { ...SPLIT_CHILD, order: 1 },
        ],
      }).map((child) => child.order),
    ).toEqual([1, 2]);
  });
});

describe("requirementsLine", () => {
  test("names the count of the criteria and of the open points", () => {
    expect(
      requirementsLine({
        acceptanceCriteria: ["a", "b", "c"],
        openQuestions: ["q"],
      }),
    ).toBe("要件: 受け入れ条件3件、決まっていない点1件");
  });

  test("names only the criteria when no point is open", () => {
    expect(
      requirementsLine({ acceptanceCriteria: ["a"], openQuestions: [] }),
    ).toBe("要件: 受け入れ条件1件");
  });

  test("does not put the text of the agent in the line", () => {
    expect(
      requirementsLine({
        acceptanceCriteria: ["SECRET criterion"],
        openQuestions: ["SECRET?"],
      }),
    ).not.toContain("SECRET");
  });
});

describe("the words of the documents", () => {
  test("names the requirements and the design", () => {
    expect([
      GATE_DOCUMENT_TEXTS.requirements.label,
      GATE_DOCUMENT_TEXTS.design.label,
    ]).toEqual(["要件", "設計"]);
  });

  test("names the five sections of the requirements", () => {
    expect(Object.values(REQUIREMENTS_SECTION_LABELS)).toEqual([
      "要約",
      "受け入れ条件",
      "守る条件",
      "やらないこと",
      "決まっていない点",
    ]);
  });

  test("names the fixed sections of the design", () => {
    expect(Object.values(DESIGN_SECTION_LABELS)).toEqual([
      "要約",
      "方針",
      "影響の範囲",
      "変える見込みのファイル",
      "決まっていない点",
    ]);
  });

  test.each([
    ["requirements", "要件は端末でないため表示していません"],
    ["design", "設計は端末でないため表示していません"],
  ] as const)(
    "tells how to read the %s that is withheld",
    (document, start) => {
      expect(gateWithheldText(document, 12)).toBe(
        `${start}。端末で afktory show 12 を開いて読んでください`,
      );
    },
  );

  test("names the documents as the server does", () => {
    expect(GATE_DOCUMENT_NAMES).toEqual(SERVER_NAMES);
  });
});

describe("decisionSections", () => {
  test("puts the headings of the overview on the lists, and says when a person acts", () => {
    expect(
      decisionSections({
        irreversible: ["The notes are deleted."],
        personSteps: [
          { at: "before_merge", text: "Export the notes." },
          { at: "after_merge", text: "Turn it on." },
        ],
        notDoing: ["A search over the comments"],
        alternatives: [{ option: "A new page", reason: "One more click" }],
      }),
    ).toEqual([
      { title: "取り返しがつかないこと", items: ["The notes are deleted."] },
      {
        title: "承認した後に、あなたがすること",
        items: ["マージの前: Export the notes.", "マージの後: Turn it on."],
      },
      { title: "やらないこと", items: ["A search over the comments"] },
      { title: "採らなかった案", items: ["A new page: One more click"] },
    ]);
  });

  test.each<[string, Parameters<typeof decisionSections>[0]]>([
    ["a design from before the field", null],
    [
      "a design with nothing to tell",
      { irreversible: [], personSteps: [], notDoing: [], alternatives: [] },
    ],
  ])("has no section for %s", (_name, decision) => {
    expect(decisionSections(decision)).toEqual([]);
  });
});

describe("notApplicableSectionsText", () => {
  test("names the sections that a design left out, in the fixed order", () => {
    expect(
      notApplicableSectionsText([
        { kind: "test" },
        { kind: "screen" },
        { kind: "flow" },
        { kind: "security" },
        { kind: "operation" },
      ]),
    ).toBe("当てはまらない節: データ、外部とのつなぎ目、移行と戻し方");
  });

  test("says nothing when every section applies", () => {
    expect(
      notApplicableSectionsText(DESIGN_SECTION_KINDS.map((kind) => ({ kind }))),
    ).toBeUndefined();
  });

  test("uses the names and the order of the server", () => {
    expect(Object.entries(DESIGN_SECTION_TITLES)).toEqual(
      DESIGN_SECTION_KINDS.map((kind) => [kind, DESIGN_SECTIONS[kind].title]),
    );
  });
});

describe("redoNoteLabel", () => {
  test("says that a note came over MCP", () => {
    expect(redoNoteLabel("mcp")).toBe("直してほしい点（MCP から）");
  });

  test.each([["screen"], ["phone"], [null], [undefined]] as const)(
    "says only what the note is for the entry %p",
    (entry) => {
      expect(redoNoteLabel(entry)).toBe("直してほしい点");
    },
  );
});

describe("approvedTextOf", () => {
  const NOW = new Date("2026-12-15T03:00:00.000Z");
  const AT = "2026-12-14T15:20:00.000Z";

  test.each([
    ["screen", "12月15日 0:20 に承認"],
    ["mcp", "12月15日 0:20 に MCP から承認"],
    ["phone", "12月15日 0:20 に承認"],
    [null, "12月15日 0:20 に承認"],
  ] as const)(
    "says when the document was approved (entry %s)",
    (approvedEntry, expected) => {
      expect(
        approvedTextOf({ approvedAt: AT, approvedEntry }, NOW, "Asia/Tokyo"),
      ).toBe(expected);
    },
  );

  test("says nothing for a document that nobody approved", () => {
    expect(
      approvedTextOf({ approvedAt: null, approvedEntry: null }, NOW),
    ).toBeUndefined();
  });
});
