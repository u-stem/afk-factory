import { describe, expect, test } from "bun:test";

import {
  canonicalDesignText,
  type Design,
  DESIGN_FIELD_LIMITS,
  DESIGN_LIMITS,
  designApproved,
  designCap,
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

describe("designCap", () => {
  const PLENTY = { budgetUsd: 100, timeMs: 100 * 60_000 };
  const NONE = { costUsd: 0, activeMs: 0 };

  test("gives the cap of the design when the run has plenty left", () => {
    expect(designCap({ spent: NONE, left: PLENTY })).toEqual({
      kind: "cap",
      budgetUsd: DESIGN_LIMITS.capUsd,
      timeMs: DESIGN_LIMITS.capMs,
    });
  });

  test("narrows the money to what is left after the reserve", () => {
    const left = { ...PLENTY, budgetUsd: DESIGN_LIMITS.reserveUsd + 0.75 };

    expect(designCap({ spent: NONE, left })).toMatchObject({
      kind: "cap",
      budgetUsd: 0.75,
    });
  });

  test("narrows the time to what is left after the reserve", () => {
    const left = { ...PLENTY, timeMs: DESIGN_LIMITS.reserveMs + 60_000 };

    expect(designCap({ spent: NONE, left })).toMatchObject({
      kind: "cap",
      timeMs: 60_000,
    });
  });

  test("counts what an earlier start of the design already spent", () => {
    const spent = { costUsd: 1.5, activeMs: 4 * 60_000 };

    expect(designCap({ spent, left: PLENTY })).toEqual({
      kind: "cap",
      budgetUsd: DESIGN_LIMITS.capUsd,
      timeMs: DESIGN_LIMITS.capMs,
    });
  });

  test("is short of money when the run keeps no more than the reserve", () => {
    const left = { ...PLENTY, budgetUsd: DESIGN_LIMITS.reserveUsd };

    expect(designCap({ spent: NONE, left })).toEqual({
      kind: "short",
      limit: "budget",
    });
  });

  test("is short of money when the cap of the design is used up", () => {
    const spent = { costUsd: DESIGN_LIMITS.capUsd, activeMs: 0 };

    expect(designCap({ spent, left: PLENTY })).toEqual({
      kind: "short",
      limit: "budget",
    });
  });

  test("is short of time when the run keeps no more than the reserve", () => {
    const left = { ...PLENTY, timeMs: DESIGN_LIMITS.reserveMs };

    expect(designCap({ spent: NONE, left })).toEqual({
      kind: "short",
      limit: "time",
    });
  });

  test("is short of time when the cap of the design is used up", () => {
    const spent = { costUsd: 0, activeMs: DESIGN_LIMITS.capMs };

    expect(designCap({ spent, left: PLENTY })).toEqual({
      kind: "short",
      limit: "time",
    });
  });
});

describe("designApproved", () => {
  test("is true when the approved digest is the digest of the design", () => {
    expect(designApproved({ digest: "abc", approvedDigest: "abc" })).toBe(true);
  });

  test("is false when nobody approved the design", () => {
    expect(designApproved({ digest: "abc", approvedDigest: null })).toBe(false);
  });

  test("is false when the approval was for another text of the design", () => {
    expect(designApproved({ digest: "abc", approvedDigest: "abd" })).toBe(
      false,
    );
  });
});
