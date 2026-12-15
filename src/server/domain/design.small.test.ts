import { describe, expect, test } from "bun:test";

import {
  canonicalDesignText,
  type Design,
  DESIGN_FIELD_LIMITS,
  readDesign,
} from "@/server/domain/design";

const DRAFT = {
  summary: "Add a search box",
  approach: "Filter the posts by title in the list component.",
  files: ["src/list.ts"],
  openQuestions: ["Should the search ignore case?"],
};

const READ = (design: Design) => ({ kind: "read", design }) as const;

describe("readDesign", () => {
  test("reads a design that fits the limits as it is", () => {
    expect(readDesign(DRAFT)).toEqual(READ(DRAFT));
  });

  test("makes the summary one line", () => {
    expect(readDesign({ ...DRAFT, summary: "Add a\n  search   box" })).toEqual(
      READ({ ...DRAFT, summary: "Add a search box" }),
    );
  });

  test("accepts an approach that is exactly at its limit", () => {
    const approach = "a".repeat(DESIGN_FIELD_LIMITS.approach);

    expect(readDesign({ ...DRAFT, approach })).toEqual(
      READ({ ...DRAFT, approach }),
    );
  });

  test("does not cut an approach over its limit, and names the limit", () => {
    expect(
      readDesign({
        ...DRAFT,
        approach: "a".repeat(DESIGN_FIELD_LIMITS.approach + 1),
      }),
    ).toEqual({
      kind: "over_limit",
      exceeded: [{ field: "approach", limit: DESIGN_FIELD_LIMITS.approach }],
    });
  });

  test("does not cut a summary over its limit, and names the limit", () => {
    expect(
      readDesign({
        ...DRAFT,
        summary: "s".repeat(DESIGN_FIELD_LIMITS.summary + 1),
      }),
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

    expect(readDesign({ ...DRAFT, files })).toEqual({
      kind: "over_limit",
      exceeded: [{ field: "files", limit: DESIGN_FIELD_LIMITS.files }],
    });
  });

  test("names the position of a path over its limit", () => {
    expect(
      readDesign({
        ...DRAFT,
        files: ["src/ok.ts", `src/${"a".repeat(DESIGN_FIELD_LIMITS.file)}.ts`],
      }),
    ).toEqual({
      kind: "over_limit",
      exceeded: [
        { field: "file", limit: DESIGN_FIELD_LIMITS.file, position: 2 },
      ],
    });
  });

  test("names every field that is over its limit", () => {
    expect(
      readDesign({
        ...DRAFT,
        summary: "s".repeat(DESIGN_FIELD_LIMITS.summary + 1),
        openQuestions: Array.from(
          { length: DESIGN_FIELD_LIMITS.openQuestions + 1 },
          (_, index) => `Question ${index}?`,
        ),
      }),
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
      readDesign({ ...DRAFT, files: ["", " "], openQuestions: [""] }),
    ).toEqual(READ({ ...DRAFT, files: [], openQuestions: [] }));
  });

  test("reads nothing from an empty summary", () => {
    expect(readDesign({ ...DRAFT, summary: " " })).toEqual({ kind: "invalid" });
  });

  test("reads nothing from an empty approach", () => {
    expect(readDesign({ ...DRAFT, approach: "" })).toEqual({
      kind: "invalid",
    });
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
