import { describe, expect, test } from "bun:test";

import {
  canonicalDesignText,
  type Design,
  DESIGN_FIELD_LIMITS,
  toDesign,
} from "@/server/domain/design";

const DRAFT = {
  summary: "Add a search box",
  approach: "Filter the posts by title in the list component.",
  files: ["src/list.ts"],
  openQuestions: ["Should the search ignore case?"],
};

describe("toDesign", () => {
  test("keeps a design that fits the limits as it is", () => {
    expect(toDesign(DRAFT)).toEqual(DRAFT);
  });

  test("makes the summary one line", () => {
    expect(
      toDesign({ ...DRAFT, summary: "Add a\n  search   box" })?.summary,
    ).toBe("Add a search box");
  });

  test("cuts the approach at its limit", () => {
    const approach = toDesign({
      ...DRAFT,
      approach: "a".repeat(DESIGN_FIELD_LIMITS.approach + 1),
    })?.approach;

    expect(Array.from(approach ?? "").length).toBe(
      DESIGN_FIELD_LIMITS.approach,
    );
  });

  test("drops the files over the count limit", () => {
    const files = Array.from(
      { length: DESIGN_FIELD_LIMITS.files + 1 },
      (_, index) => `src/${index}.ts`,
    );

    expect(toDesign({ ...DRAFT, files })?.files).toHaveLength(
      DESIGN_FIELD_LIMITS.files,
    );
  });

  test("drops the empty lines of the files and the open questions", () => {
    expect(
      toDesign({ ...DRAFT, files: ["", " "], openQuestions: [""] }),
    ).toEqual({ ...DRAFT, files: [], openQuestions: [] });
  });

  test("returns nothing for an empty summary", () => {
    expect(toDesign({ ...DRAFT, summary: " " })).toBeUndefined();
  });

  test("returns nothing for an empty approach", () => {
    expect(toDesign({ ...DRAFT, approach: "" })).toBeUndefined();
  });
});

describe("canonicalDesignText", () => {
  const design: Design = DRAFT;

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

  test("does not mix a file into the open questions", () => {
    expect(
      canonicalDesignText({ ...design, files: ["a"], openQuestions: [] }),
    ).not.toBe(
      canonicalDesignText({ ...design, files: [], openQuestions: ["a"] }),
    );
  });
});
