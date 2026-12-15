import { describe, expect, test } from "bun:test";

import {
  canonicalRequirementsText,
  type Requirements,
  REQUIREMENTS_FIELD_LIMITS,
  toRequirements,
} from "@/server/domain/requirements";

const DRAFT = {
  summary: "Search the posts by title",
  acceptanceCriteria: ["Typing in the box narrows the list to matching titles"],
  outOfScope: ["Searching the body of a post"],
  openQuestions: ["Should the search ignore case?"],
};

describe("toRequirements", () => {
  test("keeps requirements that fit the limits as they are", () => {
    expect(toRequirements(DRAFT)).toEqual(DRAFT);
  });

  test("makes the summary one line", () => {
    expect(
      toRequirements({ ...DRAFT, summary: "Search\n  the   posts" })?.summary,
    ).toBe("Search the posts");
  });

  test("cuts a criterion at its limit", () => {
    const criterion = toRequirements({
      ...DRAFT,
      acceptanceCriteria: [
        "a".repeat(REQUIREMENTS_FIELD_LIMITS.acceptanceCriterion + 1),
      ],
    })?.acceptanceCriteria[0];

    expect(Array.from(criterion ?? "").length).toBe(
      REQUIREMENTS_FIELD_LIMITS.acceptanceCriterion,
    );
  });

  test("drops the criteria over the count limit", () => {
    const acceptanceCriteria = Array.from(
      { length: REQUIREMENTS_FIELD_LIMITS.acceptanceCriteria + 1 },
      (_, index) => `Criterion ${index}`,
    );

    expect(
      toRequirements({ ...DRAFT, acceptanceCriteria })?.acceptanceCriteria,
    ).toHaveLength(REQUIREMENTS_FIELD_LIMITS.acceptanceCriteria);
  });

  test("drops the empty lines of the lists", () => {
    expect(
      toRequirements({
        ...DRAFT,
        outOfScope: ["", " "],
        openQuestions: [""],
      }),
    ).toEqual({ ...DRAFT, outOfScope: [], openQuestions: [] });
  });

  test("returns nothing for an empty summary", () => {
    expect(toRequirements({ ...DRAFT, summary: " " })).toBeUndefined();
  });

  test("returns nothing when no criterion is left", () => {
    expect(
      toRequirements({ ...DRAFT, acceptanceCriteria: ["", " "] }),
    ).toBeUndefined();
  });
});

describe("canonicalRequirementsText", () => {
  const requirements: Requirements = DRAFT;

  test("gives the same text for the same requirements", () => {
    expect(canonicalRequirementsText({ ...requirements })).toBe(
      canonicalRequirementsText(requirements),
    );
  });

  test.each<[string, Partial<Requirements>]>([
    ["summary", { summary: "Other" }],
    ["criteria", { acceptanceCriteria: ["Other"] }],
    ["out of scope", { outOfScope: [] }],
    ["open questions", { openQuestions: [] }],
  ])("gives another text when the %s differs", (_field, changed) => {
    expect(canonicalRequirementsText({ ...requirements, ...changed })).not.toBe(
      canonicalRequirementsText(requirements),
    );
  });

  test("does not mix an out-of-scope item into the open questions", () => {
    expect(
      canonicalRequirementsText({
        ...requirements,
        outOfScope: ["a"],
        openQuestions: [],
      }),
    ).not.toBe(
      canonicalRequirementsText({
        ...requirements,
        outOfScope: [],
        openQuestions: ["a"],
      }),
    );
  });
});
