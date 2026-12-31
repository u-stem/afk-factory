import { describe, expect, test } from "bun:test";

import {
  parentPlan,
  UNREADABLE_PARENT_PLAN,
} from "@/server/application/run-work-item-parent-prompts";
import type { Design } from "@/server/domain/design";
import type { Requirements } from "@/server/domain/requirements";

const REQUIREMENTS: Requirements = {
  summary: "Readers can search the posts",
  acceptanceCriteria: ["The list narrows by title"],
  constraints: ["Keep the order", "Answer in a second"],
  outOfScope: ["Search by date"],
  openQuestions: ["Which limit? 50 is advised."],
};
const DESIGN: Design = {
  summary: "Add a search box",
  approach: "Filter the list.",
  files: ["src/list.ts"],
  openQuestions: ["Which component?"],
  details: {
    impact: "The drafts use the same list.",
    sections: [{ kind: "test", text: "Narrow the list." }],
  },
  decision: {
    irreversible: ["The notes are deleted."],
    personSteps: [{ at: "after_merge", text: "Turn it on." }],
    notDoing: ["Search by tag"],
    alternatives: [{ option: "A new page", reason: "One more click" }],
  },
};
const BARE: Design = {
  summary: "Add a search box",
  approach: "Filter the list.",
  files: [],
  openQuestions: [],
};

const CHILD = { sections: ["test"] } as const;

describe("parentPlan", () => {
  test("hands every field that the description of the child does not have", () => {
    expect(parentPlan(REQUIREMENTS, DESIGN, CHILD)[0]?.parts).toEqual([
      {
        label: "parent-constraints",
        text: "Keep the order\nAnswer in a second",
      },
      { label: "parent-out-of-scope", text: "Search by date" },
      { label: "parent-not-doing", text: "Search by tag" },
      {
        label: "parent-requirements-open-questions",
        text: "Which limit? 50 is advised.",
      },
      { label: "parent-impact", text: "The drafts use the same list." },
      { label: "parent-sections", text: "# テスト(test)\n\nNarrow the list." },
      { label: "parent-design-open-questions", text: "Which component?" },
    ]);
  });

  test("names every fence in the lines", () => {
    const [plan] = parentPlan(REQUIREMENTS, DESIGN, CHILD);
    const lines = plan?.lines("n1").join("\n") ?? "";

    expect(
      plan?.parts.filter(({ label }) => !lines.includes(`- <${label}-n1>: `)),
    ).toEqual([]);
  });

  test("leaves out the fields that are empty", () => {
    expect(
      parentPlan(
        { ...REQUIREMENTS, outOfScope: [], openQuestions: [] },
        BARE,
        CHILD,
      )[0]?.parts.map(({ label }) => label),
    ).toEqual(["parent-constraints"]);
  });

  test("hands nothing when every field is empty", () => {
    expect(
      parentPlan(
        {
          ...REQUIREMENTS,
          constraints: [],
          outOfScope: [],
          openQuestions: [],
        },
        BARE,
        CHILD,
      ),
    ).toEqual([]);
  });

  describe("the sections of the design", () => {
    const TWO: Design = {
      ...DESIGN,
      details: {
        impact: "None.",
        sections: [
          { kind: "data", text: "A new column." },
          { kind: "test", text: "Narrow the list." },
        ],
      },
    };
    const sectionsOf = (child: Parameters<typeof parentPlan>[2]) => {
      const [plan] = parentPlan(REQUIREMENTS, TWO, child);
      return {
        text: plan?.parts.find(({ label }) => label === "parent-sections")
          ?.text,
        lines: plan?.lines("n1").join("\n") ?? "",
      };
    };

    test("hands only those of the child, and names the others", () => {
      const { text, lines } = sectionsOf({ sections: ["test"] });

      expect([
        text,
        lines.includes(
          "このサブタスクに当てはめていない節もあります。データ です。",
        ),
      ]).toEqual(["# テスト(test)\n\nNarrow the list.", true]);
    });

    test("hands all of them to a child of a split that did not assign them", () => {
      const { text, lines } = sectionsOf({});

      expect([
        text?.includes("A new column."),
        text?.includes("Narrow the list."),
        lines.includes("当てはめていない節"),
      ]).toEqual([true, true, false]);
    });

    test("names the sections to a child that none of them was assigned to", () => {
      const { text, lines } = sectionsOf({ sections: [] });

      expect([text, lines.includes("データ、テスト")]).toEqual([
        undefined,
        true,
      ]);
    });
  });
});

describe("UNREADABLE_PARENT_PLAN", () => {
  test("asks to tell in the pull request that the constraints were not checked", () => {
    expect(UNREADABLE_PARENT_PLAN.lines("n1").join("")).toContain(
      "確認したことの欄に、未確認として書いてください。",
    );
  });
});
