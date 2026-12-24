import { describe, expect, test } from "bun:test";

import { parentPlan } from "@/server/application/run-work-item-parent-prompts";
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
};
const BARE: Design = {
  summary: "Add a search box",
  approach: "Filter the list.",
  files: [],
  openQuestions: [],
};

describe("parentPlan", () => {
  test("hands every field that the description of the child does not have", () => {
    expect(parentPlan(REQUIREMENTS, DESIGN)?.parts).toEqual([
      {
        label: "parent-constraints",
        text: "Keep the order\nAnswer in a second",
      },
      { label: "parent-out-of-scope", text: "Search by date" },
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
    const plan = parentPlan(REQUIREMENTS, DESIGN);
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
      )?.parts.map(({ label }) => label),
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
      ),
    ).toBeUndefined();
  });
});
