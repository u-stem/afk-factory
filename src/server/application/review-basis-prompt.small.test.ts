import { describe, expect, test } from "bun:test";

import {
  basisLines,
  basisParts,
  type ReviewBasis,
} from "@/server/application/review-basis-prompt";

const NONE: ReviewBasis = {
  summary: "",
  outOfScope: [],
  openQuestions: [],
  design: null,
};

const DESIGN = {
  summary: "Add a search box",
  approach: "Filter the list.",
  files: [],
  openQuestions: [],
};

const ALL: ReviewBasis = {
  summary: "Readers can search",
  outOfScope: ["Searching the body"],
  openQuestions: ["Which label?"],
  design: { design: DESIGN, sections: [], shared: false },
};

const NOT_PUBLIC = "要件と設計の文は公開されていない";
const SHARED = "このサブタスクが受け持たない分は、抜けにしないでください";

describe("basisParts", () => {
  test("fences the fields that have a text", () => {
    expect(
      basisParts(ALL)
        .slice(0, 3)
        .map(({ label, text }) => [label, text]),
    ).toEqual([
      ["requirements-summary", "Readers can search"],
      ["out-of-scope", "Searching the body"],
      ["requirements-open-questions", "Which label?"],
    ]);
  });

  test("fences the design under names that start with design-", () => {
    expect(
      basisParts({ ...NONE, design: ALL.design }).filter(
        ({ label }) => !label.startsWith("design-"),
      ),
    ).toEqual([]);
  });

  test("has the approach of the design", () => {
    expect(basisParts(ALL).map(({ text }) => text)).toContain(
      "Filter the list.",
    );
  });

  test("is empty without requirements and a design", () => {
    expect(basisParts(NONE)).toEqual([]);
  });
});

describe("basisLines", () => {
  test("tells how to read each field and not to copy it", () => {
    const text = basisLines(ALL, "n1").join("\n");

    expect(
      [
        "<requirements-summary-n1>",
        "<out-of-scope-n1>",
        "<requirements-open-questions-n1>",
        "design- で始まり n1 で終わる",
        NOT_PUBLIC,
      ].filter((part) => !text.includes(part)),
    ).toEqual([]);
  });

  test.each<[string, Partial<ReviewBasis>]>([
    [
      "the design of the parent",
      { design: { design: DESIGN, sections: [], shared: true } },
    ],
    ["the requirements of the parent", { summary: "All", inherited: true }],
  ])(
    "tells not to miss the share of other sub-items with %s",
    (_case, over) => {
      expect(basisLines({ ...NONE, ...over }, "n1").join("\n")).toContain(
        SHARED,
      );
    },
  );

  test("does not call the own design of a sub-item the one of the parent", () => {
    expect(basisLines({ ...ALL, inherited: true }, "n1").join("\n")).toContain(
      "- 要件の要約と、決まっていない点には、親の全体のもの",
    );
  });

  test("names the sections of the design that the sub-item takes", () => {
    expect(
      basisLines(
        {
          ...NONE,
          design: {
            design: DESIGN,
            sections: ["data", "migration"],
            shared: true,
          },
        },
        "n1",
      ).join("\n"),
    ).toContain("受け持つのは「データ」「移行と戻し方」です");
  });

  test("does not speak of a parent for the own design", () => {
    expect(basisLines(ALL, "n1").join("\n")).not.toContain("サブタスク");
  });

  test.each([
    ["what it leaves out", { notDoing: ["Search by date"] }, true],
    [
      "what a person does",
      { personSteps: [{ at: "after_merge" as const, text: "Turn it on" }] },
      true,
    ],
    ["neither", { irreversible: ["The notes go"] }, false],
  ])(
    "tells not to miss what the design leaves to others (%s)",
    (_name, written, tells) => {
      const decision = {
        irreversible: [],
        personSteps: [],
        notDoing: [],
        alternatives: [],
        ...written,
      };
      const design = {
        design: { ...DESIGN, decision },
        sections: [],
        shared: false,
      };

      expect(
        basisLines({ ...NONE, design }, "n1")
          .join("\n")
          .includes("していないことを、指摘にしないでください"),
      ).toBe(tells);
    },
  );

  test("adds nothing without requirements and a design", () => {
    expect(basisLines(NONE, "n1")).toEqual([]);
  });
});
