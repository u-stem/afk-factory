import { describe, expect, test } from "bun:test";

import {
  canonicalDesignText,
  type Design,
  DESIGN_FIELD_LIMITS,
  type DesignDraft,
  overlongChildItems,
  readDesign,
  saysHardToUndo,
} from "@/server/domain/design";
import {
  DESIGN_DECISION_LIMITS,
  type DesignDecision,
} from "@/server/domain/design-decision";
import type {
  DesignSectionKind,
  DesignSectionProblem,
} from "@/server/domain/design-sections";
import {
  childDescription,
  type DesignChild,
  type DesignSplit,
} from "@/server/domain/work-item-split";

// 分ける案の欄を足す前に保存した設計。
const WITHOUT_SPLIT = {
  summary: "Add a search box",
  approach: "Filter the posts by title in the list component.",
  files: ["src/list.ts"],
  openQuestions: ["Should the search ignore case?"],
};

// 承認の判断に使うことの欄がある答え。
type Answer = DesignDraft & { readonly decision: DesignDecision };

const DRAFT: Answer = {
  ...WITHOUT_SPLIT,
  split: { children: [], noSplitReason: "One small change" },
  impact: "The list of the drafts uses the same component.",
  sections: [
    { kind: "screen", text: "A box above the list." },
    { kind: "test", text: "Narrow the list by a word." },
  ],
  notApplicable: [
    "data",
    "interface",
    "flow",
    "security",
    "migration",
    "operation",
  ],
  decision: {
    irreversible: ["The old list is deleted."],
    personSteps: [{ at: "before_merge", text: "Export the old list." }],
    notDoing: ["A search over the comments"],
    alternatives: [{ option: "A new page", reason: "It needs one more click" }],
  },
};

// 分ける案を確かめない文脈。要件を書かないパターンの設計と同じである。
const UNSPLITTABLE = { criteriaCount: undefined, splittable: false };

// 書いた欄から作る、読めた設計。当てはまらない節は、設計に残らない。
const READ = ({
  impact,
  sections,
  notApplicable: _notApplicable,
  ...rest
}: Answer) =>
  ({
    kind: "read",
    design: { ...rest, details: { impact, sections } },
  }) as const;

describe("readDesign", () => {
  test("reads a design that fits the limits as it is", () => {
    expect(readDesign(DRAFT, UNSPLITTABLE)).toEqual(READ(DRAFT));
  });

  test("makes the summary one line", () => {
    expect(
      readDesign({ ...DRAFT, summary: "Add a\n  search   box" }, UNSPLITTABLE),
    ).toEqual(READ({ ...DRAFT, summary: "Add a search box" }));
  });

  test("accepts an approach that is exactly at its limit", () => {
    const approach = "a".repeat(DESIGN_FIELD_LIMITS.approach);

    expect(readDesign({ ...DRAFT, approach }, UNSPLITTABLE)).toEqual(
      READ({ ...DRAFT, approach }),
    );
  });

  test("does not cut an approach over its limit, and names the limit", () => {
    expect(
      readDesign(
        {
          ...DRAFT,
          approach: "a".repeat(DESIGN_FIELD_LIMITS.approach + 1),
        },
        UNSPLITTABLE,
      ),
    ).toEqual({
      kind: "over_limit",
      exceeded: [{ field: "approach", limit: DESIGN_FIELD_LIMITS.approach }],
    });
  });

  test("does not cut a summary over its limit, and names the limit", () => {
    expect(
      readDesign(
        {
          ...DRAFT,
          summary: "s".repeat(DESIGN_FIELD_LIMITS.summary + 1),
        },
        UNSPLITTABLE,
      ),
    ).toEqual({
      kind: "over_limit",
      exceeded: [{ field: "summary", limit: DESIGN_FIELD_LIMITS.summary }],
    });
  });

  test("does not drop the files over the count limit, and names the limit", () => {
    const files = Array.from(
      { length: DESIGN_FIELD_LIMITS.files + 1 },
      (_, index) => `src/file-${index}.ts`,
    );

    expect(readDesign({ ...DRAFT, files }, UNSPLITTABLE)).toEqual({
      kind: "over_limit",
      exceeded: [{ field: "files", limit: DESIGN_FIELD_LIMITS.files }],
    });
  });

  test("names the position of a path over its limit", () => {
    expect(
      readDesign(
        {
          ...DRAFT,
          files: [
            "src/ok.ts",
            `src/${"a".repeat(DESIGN_FIELD_LIMITS.file)}.ts`,
          ],
        },
        UNSPLITTABLE,
      ),
    ).toEqual({
      kind: "over_limit",
      exceeded: [
        { field: "file", limit: DESIGN_FIELD_LIMITS.file, position: 2 },
      ],
    });
  });

  test("names every field that is over its limit", () => {
    expect(
      readDesign(
        {
          ...DRAFT,
          summary: "s".repeat(DESIGN_FIELD_LIMITS.summary + 1),
          openQuestions: Array.from(
            { length: DESIGN_FIELD_LIMITS.openQuestions + 1 },
            (_, index) => `Question ${index}?`,
          ),
        },
        UNSPLITTABLE,
      ),
    ).toEqual({
      kind: "over_limit",
      exceeded: [
        { field: "summary", limit: DESIGN_FIELD_LIMITS.summary },
        {
          field: "openQuestions",
          limit: DESIGN_FIELD_LIMITS.openQuestions,
        },
      ],
    });
  });

  test("drops the empty lines of the files and the open questions", () => {
    expect(
      readDesign(
        { ...DRAFT, files: ["", " "], openQuestions: [""] },
        UNSPLITTABLE,
      ),
    ).toEqual(READ({ ...DRAFT, files: [], openQuestions: [] }));
  });

  test("reads nothing from an empty summary", () => {
    expect(readDesign({ ...DRAFT, summary: " " }, UNSPLITTABLE)).toEqual({
      kind: "invalid",
    });
  });

  test("reads nothing from an empty approach", () => {
    expect(readDesign({ ...DRAFT, approach: "" }, UNSPLITTABLE)).toEqual({
      kind: "invalid",
    });
  });
});

// 受け入れ条件が3件の要件から、分けてよいタスクの設計を読む文脈。
const SPLITTABLE = { criteriaCount: 3, splittable: true };

const CHILD = {
  title: "Add the box",
  description: "Put a search box above the list.",
  criteria: [1, 2],
  order: 1,
  dependsOn: [],
  sections: ["screen", "test"],
} as const satisfies DesignChild;
const SECOND_CHILD = {
  title: "Filter the list",
  description: "Narrow the list.",
  criteria: [3],
  order: 2,
  dependsOn: [1],
  sections: ["test"],
} as const satisfies DesignChild;
const SPLIT = { children: [CHILD, SECOND_CHILD], noSplitReason: "" };

describe("canonicalDesignText of a design with an impact", () => {
  const details = { impact: DRAFT.impact, sections: DRAFT.sections };

  test("keeps the text of a design stored before the impact", () => {
    expect(canonicalDesignText({ ...WITHOUT_SPLIT, split: DRAFT.split })).toBe(
      '["Add a search box","Filter the posts by title in the list component.",["src/list.ts"],["Should the search ignore case?"],[[],"One small change"]]',
    );
  });

  test.each([
    ["the impact", { ...details, impact: "None" }],
    ["a section", { ...details, sections: DRAFT.sections.slice(1) }],
  ])("tells designs apart by %s", (_case, changed) => {
    const design = { ...WITHOUT_SPLIT, split: DRAFT.split };

    expect(canonicalDesignText({ ...design, details: changed })).not.toBe(
      canonicalDesignText({ ...design, details }),
    );
  });

  test("keeps the text of a design with an impact", () => {
    expect(
      canonicalDesignText({ ...WITHOUT_SPLIT, split: DRAFT.split, details }),
    ).toBe(
      '["Add a search box","Filter the posts by title in the list component.",["src/list.ts"],["Should the search ignore case?"],[[],"One small change"],["The list of the drafts uses the same component.",[["screen","A box above the list."],["test","Narrow the list by a word."]]]]',
    );
  });

  test("takes a design with an impact and no split", () => {
    expect(canonicalDesignText({ ...WITHOUT_SPLIT, details })).toContain(
      ',null,["The list of the drafts',
    );
  });
});

describe("canonicalDesignText of a design with a decision", () => {
  const design: Design = {
    ...WITHOUT_SPLIT,
    split: DRAFT.split,
    details: { impact: "None.", sections: [] },
  };
  const { decision } = DRAFT;

  test("adds it after the text that the design had before", () => {
    expect(
      canonicalDesignText({ ...design, decision }).replace(
        canonicalDesignText(design).slice(0, -1),
        "",
      ),
    ).toBe(
      ',[["The old list is deleted."],[["before_merge","Export the old list."]],["A search over the comments"],[["A new page","It needs one more click"]]]]',
    );
  });

  test.each<[string, Partial<DesignDecision>]>([
    ["what cannot be undone", { irreversible: [] }],
    [
      "when a person acts",
      { personSteps: [{ at: "after_merge", text: "Export the old list." }] },
    ],
    ["what is left out", { notDoing: [] }],
    ["the rejected options", { alternatives: [] }],
  ])("tells designs apart by %s", (_case, changed) => {
    expect(
      canonicalDesignText({ ...design, decision: { ...decision, ...changed } }),
    ).not.toBe(canonicalDesignText({ ...design, decision }));
  });
});

describe("readDesign with a decision", () => {
  test("does not cut a text over its limit, and names its place", () => {
    const notDoing = ["Short", "a".repeat(DESIGN_DECISION_LIMITS.text + 1)];

    expect(
      readDesign(
        { ...DRAFT, decision: { ...DRAFT.decision, notDoing } },
        UNSPLITTABLE,
      ),
    ).toEqual({
      kind: "over_limit",
      exceeded: [
        { field: "notDoing", limit: DESIGN_DECISION_LIMITS.text, position: 2 },
      ],
    });
  });

  test("reads nothing from a design without the field, and says why", () => {
    expect(readDesign({ ...DRAFT, decision: null }, UNSPLITTABLE)).toEqual({
      kind: "invalid",
      problem: "no_decision",
    });
  });
});

describe("saysHardToUndo", () => {
  const details = (kind: DesignSectionKind) => ({
    impact: "None.",
    sections: [{ kind, text: "Text." }],
  });
  const nothing = { ...DRAFT.decision, irreversible: [] };

  test.each<[string, Parameters<typeof saysHardToUndo>[0], boolean]>([
    ["a section on how to move", { details: details("migration") }, true],
    ["something that cannot be undone", { decision: DRAFT.decision }, true],
    [
      "neither of them",
      { details: details("screen"), decision: nothing },
      false,
    ],
    ["no field for them", {}, false],
  ])("answers for a design with %s", (_name, design, expected) => {
    expect(saysHardToUndo(design)).toBe(expected);
  });
});

describe("readDesign with an impact and sections", () => {
  test("puts the sections in the fixed order", () => {
    expect(
      readDesign(
        { ...DRAFT, sections: DRAFT.sections.toReversed() },
        UNSPLITTABLE,
      ),
    ).toEqual(READ(DRAFT));
  });

  test.each<
    [
      string,
      Partial<DesignDraft>,
      DesignSectionProblem,
      readonly DesignSectionKind[],
    ]
  >([
    ["a blank impact", { impact: " \n" }, "no_impact", []],
    [
      "a blank section",
      {
        sections: [
          { kind: "screen", text: " " },
          { kind: "test", text: "Narrow the list." },
        ],
      },
      "blank_section",
      ["screen"],
    ],
    [
      "a section written twice",
      {
        sections: [
          { kind: "screen", text: "A box." },
          { kind: "screen", text: "Another box." },
        ],
      },
      "repeated_section",
      ["screen"],
    ],
    [
      "a section that is written and does not apply",
      { notApplicable: [...DRAFT.notApplicable, "screen"] },
      "repeated_section",
      ["screen"],
    ],
    [
      "a section that was left out",
      { notApplicable: DRAFT.notApplicable.slice(1) },
      "missing_section",
      ["data"],
    ],
  ])(
    "reads nothing from %s, and says why and where",
    (_case, change, problem, kinds) => {
      expect(readDesign({ ...DRAFT, ...change }, UNSPLITTABLE)).toEqual({
        kind: "invalid",
        problem,
        kinds,
      });
    },
  );

  test("does not cut an impact over its limit, and names the limit", () => {
    expect(
      readDesign(
        { ...DRAFT, impact: "a".repeat(DESIGN_FIELD_LIMITS.impact + 1) },
        UNSPLITTABLE,
      ),
    ).toEqual({
      kind: "over_limit",
      exceeded: [{ field: "impact", limit: DESIGN_FIELD_LIMITS.impact }],
    });
  });

  test("names the place of a section over its limit", () => {
    expect(
      readDesign(
        {
          ...DRAFT,
          sections: [
            { kind: "test", text: "Narrow the list." },
            {
              kind: "screen",
              text: "a".repeat(DESIGN_FIELD_LIMITS.section + 1),
            },
          ],
        },
        UNSPLITTABLE,
      ),
    ).toEqual({
      kind: "over_limit",
      exceeded: [
        { field: "section", limit: DESIGN_FIELD_LIMITS.section, position: 2 },
      ],
    });
  });
});

describe("readDesign with a split", () => {
  test("reads a split that shares out the criteria", () => {
    expect(readDesign({ ...DRAFT, split: SPLIT }, SPLITTABLE)).toEqual(
      READ({ ...DRAFT, split: SPLIT }),
    );
  });

  test.each([
    ["may split", SPLITTABLE],
    ["may not split", UNSPLITTABLE],
  ])(
    "reads nothing from no children without a reason, for an item that %s",
    (_case, context) => {
      expect(
        readDesign(
          { ...DRAFT, split: { children: [], noSplitReason: " \n" } },
          context,
        ),
      ).toEqual({ kind: "invalid", problem: "no_reason" });
    },
  );

  test("keeps the reason not to split, in one line", () => {
    expect(
      readDesign(
        { ...DRAFT, split: { children: [], noSplitReason: "Too\n small" } },
        UNSPLITTABLE,
      ),
    ).toEqual(
      READ({ ...DRAFT, split: { children: [], noSplitReason: "Too small" } }),
    );
  });

  test("makes the title of a child one line", () => {
    const split = {
      children: [{ ...CHILD, title: "Add\n  the box" }, SECOND_CHILD],
      noSplitReason: "",
    };

    expect(readDesign({ ...DRAFT, split }, SPLITTABLE)).toEqual(
      READ({
        ...DRAFT,
        split: {
          children: [{ ...CHILD, title: "Add the box" }, SECOND_CHILD],
          noSplitReason: "",
        },
      }),
    );
  });

  test("reads nothing from a split that leaves a criterion out, and says why", () => {
    const split = {
      children: [{ ...CHILD, criteria: [1] }, SECOND_CHILD],
      noSplitReason: "",
    };

    expect(readDesign({ ...DRAFT, split }, SPLITTABLE)).toEqual({
      kind: "invalid",
      problem: "gap",
    });
  });

  test("puts the sections of a child in order, and drops the repeats", () => {
    const split = {
      children: [
        { ...CHILD, sections: ["test", "screen", "test"] as const },
        SECOND_CHILD,
      ],
      noSplitReason: "",
    };

    expect(readDesign({ ...DRAFT, split }, SPLITTABLE)).toEqual(
      READ({ ...DRAFT, split: SPLIT }),
    );
  });

  test("reads nothing when a section belongs to no child, and names it", () => {
    const split = {
      children: [{ ...CHILD, sections: ["test"] as const }, SECOND_CHILD],
      noSplitReason: "",
    };

    expect(readDesign({ ...DRAFT, split }, SPLITTABLE)).toEqual({
      kind: "invalid",
      problem: "unassigned_section",
      kinds: ["screen"],
    });
  });

  test("reads nothing from children of an item that may not split", () => {
    expect(readDesign({ ...DRAFT, split: SPLIT }, UNSPLITTABLE)).toEqual({
      kind: "invalid",
      problem: "not_splittable",
    });
  });

  test("does not drop the children over the count limit, and names the limit", () => {
    const children = Array.from(
      { length: DESIGN_FIELD_LIMITS.children + 1 },
      (_, index) => ({ ...CHILD, order: index + 1, criteria: [index + 1] }),
    );

    expect(
      readDesign(
        { ...DRAFT, split: { children, noSplitReason: "" } },
        { criteriaCount: children.length, splittable: true },
      ),
    ).toEqual({
      kind: "over_limit",
      exceeded: [{ field: "children", limit: DESIGN_FIELD_LIMITS.children }],
    });
  });

  test("does not cut the fields of the split over their limits, and names them", () => {
    const split = {
      children: [
        CHILD,
        {
          ...SECOND_CHILD,
          title: "t".repeat(DESIGN_FIELD_LIMITS.childTitle + 1),
          description: "d".repeat(DESIGN_FIELD_LIMITS.childDescription + 1),
        },
      ],
      noSplitReason: "r".repeat(DESIGN_FIELD_LIMITS.noSplitReason + 1),
    };

    expect(readDesign({ ...DRAFT, split }, SPLITTABLE)).toEqual({
      kind: "over_limit",
      exceeded: [
        {
          field: "childTitle",
          limit: DESIGN_FIELD_LIMITS.childTitle,
          position: 2,
        },
        {
          field: "childDescription",
          limit: DESIGN_FIELD_LIMITS.childDescription,
          position: 2,
        },
        { field: "noSplitReason", limit: DESIGN_FIELD_LIMITS.noSplitReason },
      ],
    });
  });

  test("accepts the fields of the split exactly at their limits", () => {
    const split = {
      children: [
        {
          ...CHILD,
          title: "t".repeat(DESIGN_FIELD_LIMITS.childTitle),
          description: "d".repeat(DESIGN_FIELD_LIMITS.childDescription),
        },
        SECOND_CHILD,
      ],
      noSplitReason: "r".repeat(DESIGN_FIELD_LIMITS.noSplitReason),
    };

    expect(readDesign({ ...DRAFT, split }, SPLITTABLE)).toEqual(
      READ({ ...DRAFT, split }),
    );
  });
});

describe("overlongChildItems", () => {
  const item = { acceptanceCriteria: ["A", "B", "C"] };
  const design = { ...DRAFT, split: SPLIT };
  // 2件目のサブタスクの、組み立てた説明の長さ。1件目より長くなるように、説明を足してある。
  const longSecond = {
    ...SECOND_CHILD,
    description: "👨‍👩‍👧".repeat(500),
  };
  const children = [CHILD, longSecond];
  const long = { ...design, split: { children, noSplitReason: "" } };
  const length =
    childDescription({ ...item, child: longSecond }).length -
    500 * ("👨‍👩‍👧".length - 1);

  test("accepts a child whose whole description is exactly at the limit, counted as the user sees it", () => {
    expect(overlongChildItems(long, item, length)).toEqual([]);
  });

  test("names only the child whose whole description is over the limit", () => {
    expect(overlongChildItems(long, item, length - 1)).toEqual([
      { field: "childItemDescription", limit: length - 1, position: 2 },
    ]);
  });

  test.each<[string, Design]>([
    ["that does not split", DRAFT],
    ["stored before the split", WITHOUT_SPLIT],
  ])("names nothing for a design %s", (_case, unsplit) => {
    expect(overlongChildItems(unsplit, item, 0)).toEqual([]);
  });
});

describe("canonicalDesignText", () => {
  const design: Design = WITHOUT_SPLIT;

  test("gives the same text for the same design", () => {
    expect(canonicalDesignText({ ...design })).toBe(
      canonicalDesignText(design),
    );
  });

  test.each<[string, Partial<Design>]>([
    ["summary", { summary: "Other" }],
    ["approach", { approach: "Other" }],
    ["files", { files: ["src/other.ts"] }],
    ["open questions", { openQuestions: [] }],
  ])("gives another text when the %s differs", (_field, changed) => {
    expect(canonicalDesignText({ ...design, ...changed })).not.toBe(
      canonicalDesignText(design),
    );
  });

  test("gives a design without a split the text it had before the split", () => {
    expect(canonicalDesignText(design)).toBe(
      JSON.stringify([
        design.summary,
        design.approach,
        design.files,
        design.openQuestions,
      ]),
    );
  });

  test.each<[string, DesignSplit]>([
    ["a split is added", SPLIT],
    ["the reason not to split differs", { children: [], noSplitReason: "x" }],
    [
      "the title of a child differs by a letter",
      { ...SPLIT, children: [{ ...CHILD, title: "Add the boy" }] },
    ],
    [
      "the description of a child differs",
      { ...SPLIT, children: [{ ...CHILD, description: "Other" }] },
    ],
    [
      "the criteria of a child differ",
      { ...SPLIT, children: [{ ...CHILD, criteria: [1] }] },
    ],
    [
      "the order of a child differs",
      { ...SPLIT, children: [{ ...CHILD, order: 2 }] },
    ],
    [
      "the dependencies of a child differ",
      { ...SPLIT, children: [{ ...CHILD, dependsOn: [2] }] },
    ],
  ])("gives another text when %s", (_case, split) => {
    const base = { ...design, split: { children: [CHILD], noSplitReason: "" } };

    expect(canonicalDesignText({ ...base, split })).not.toBe(
      canonicalDesignText(base),
    );
  });

  test("does not mix a file into the open questions", () => {
    expect(
      canonicalDesignText({ ...design, files: ["a"], openQuestions: [] }),
    ).not.toBe(
      canonicalDesignText({ ...design, files: [], openQuestions: ["a"] }),
    );
  });
});
