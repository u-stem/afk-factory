import { describe, expect, test } from "bun:test";

import {
  canonicalRequirementsText,
  readRequirements,
  type Requirements,
  REQUIREMENTS_FIELD_LIMITS,
  type RequirementsField,
} from "@/server/domain/requirements";

const DRAFT = {
  summary: "Search the posts by title",
  acceptanceCriteria: ["Typing in the box narrows the list to matching titles"],
  outOfScope: ["Searching the body of a post"],
  openQuestions: ["Should the search ignore case?"],
};

const READ = (requirements: Requirements) =>
  ({ kind: "read", requirements }) as const;

describe("readRequirements", () => {
  test("reads requirements that fit the limits as they are", () => {
    expect(readRequirements(DRAFT)).toEqual(READ(DRAFT));
  });

  test("makes the summary one line", () => {
    expect(
      readRequirements({ ...DRAFT, summary: "Search\n  the   posts" }),
    ).toEqual(READ({ ...DRAFT, summary: "Search the posts" }));
  });

  test("accepts a criterion that is exactly at its limit", () => {
    const criterion = "a".repeat(REQUIREMENTS_FIELD_LIMITS.acceptanceCriterion);

    expect(
      readRequirements({ ...DRAFT, acceptanceCriteria: [criterion] }),
    ).toEqual(READ({ ...DRAFT, acceptanceCriteria: [criterion] }));
  });

  test("accepts the criteria that are exactly at the count limit", () => {
    const acceptanceCriteria = Array.from(
      { length: REQUIREMENTS_FIELD_LIMITS.acceptanceCriteria },
      (_, index) => `Criterion ${index}`,
    );

    expect(readRequirements({ ...DRAFT, acceptanceCriteria })).toEqual(
      READ({ ...DRAFT, acceptanceCriteria }),
    );
  });

  test("does not cut a criterion over its limit, and names the limit", () => {
    expect(
      readRequirements({
        ...DRAFT,
        acceptanceCriteria: [
          "ok",
          "a".repeat(REQUIREMENTS_FIELD_LIMITS.acceptanceCriterion + 1),
        ],
      }),
    ).toEqual({
      kind: "over_limit",
      exceeded: [
        {
          field: "acceptanceCriterion",
          limit: REQUIREMENTS_FIELD_LIMITS.acceptanceCriterion,
          position: 2,
        },
      ],
    });
  });

  test("does not drop the criteria over the count limit, and names the limit", () => {
    const acceptanceCriteria = Array.from(
      { length: REQUIREMENTS_FIELD_LIMITS.acceptanceCriteria + 1 },
      (_, index) => `Criterion ${index}`,
    );

    expect(readRequirements({ ...DRAFT, acceptanceCriteria })).toEqual({
      kind: "over_limit",
      exceeded: [
        {
          field: "acceptanceCriteria",
          limit: REQUIREMENTS_FIELD_LIMITS.acceptanceCriteria,
        },
      ],
    });
  });

  test("does not cut a summary over its limit", () => {
    expect(
      readRequirements({
        ...DRAFT,
        summary: "s".repeat(REQUIREMENTS_FIELD_LIMITS.summary + 1),
      }),
    ).toEqual({
      kind: "over_limit",
      exceeded: [
        { field: "summary", limit: REQUIREMENTS_FIELD_LIMITS.summary },
      ],
    });
  });

  test.each<[string, Partial<Requirements>, RequirementsField]>([
    [
      "an out-of-scope item that is too long",
      {
        outOfScope: ["x".repeat(REQUIREMENTS_FIELD_LIMITS.outOfScopeItem + 1)],
      },
      "outOfScopeItem",
    ],
    [
      "too many out-of-scope items",
      {
        outOfScope: Array.from(
          { length: REQUIREMENTS_FIELD_LIMITS.outOfScope + 1 },
          (_, index) => `Item ${index}`,
        ),
      },
      "outOfScope",
    ],
    [
      "an open question that is too long",
      {
        openQuestions: ["x".repeat(REQUIREMENTS_FIELD_LIMITS.openQuestion + 1)],
      },
      "openQuestion",
    ],
    [
      "too many open questions",
      {
        openQuestions: Array.from(
          { length: REQUIREMENTS_FIELD_LIMITS.openQuestions + 1 },
          (_, index) => `Question ${index}`,
        ),
      },
      "openQuestions",
    ],
  ])("does not accept %s", (_name, change, field) => {
    const reading = readRequirements({ ...DRAFT, ...change });

    expect(
      reading.kind === "over_limit"
        ? reading.exceeded.map((item) => item.field)
        : reading.kind,
    ).toEqual([field]);
  });

  test("lists every limit that the answer exceeds", () => {
    const reading = readRequirements({
      ...DRAFT,
      summary: "s".repeat(REQUIREMENTS_FIELD_LIMITS.summary + 1),
      openQuestions: ["x".repeat(REQUIREMENTS_FIELD_LIMITS.openQuestion + 1)],
    });

    expect(
      reading.kind === "over_limit"
        ? reading.exceeded.map((item) => item.field)
        : reading.kind,
    ).toEqual(["summary", "openQuestion"]);
  });

  test("drops the empty lines of the lists", () => {
    expect(
      readRequirements({
        ...DRAFT,
        outOfScope: ["", " "],
        openQuestions: [""],
      }),
    ).toEqual(READ({ ...DRAFT, outOfScope: [], openQuestions: [] }));
  });

  test("does not count an empty line against the count limit", () => {
    const outOfScope = [
      ...Array.from(
        { length: REQUIREMENTS_FIELD_LIMITS.outOfScope },
        (_, index) => `Item ${index}`,
      ),
      " ",
    ];

    expect(readRequirements({ ...DRAFT, outOfScope }).kind).toBe("read");
  });

  test("is invalid for an empty summary", () => {
    expect(readRequirements({ ...DRAFT, summary: " " })).toEqual({
      kind: "invalid",
    });
  });

  test("is invalid when no criterion is left", () => {
    expect(
      readRequirements({ ...DRAFT, acceptanceCriteria: ["", " "] }),
    ).toEqual({ kind: "invalid" });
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
