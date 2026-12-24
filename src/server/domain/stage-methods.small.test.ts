import { describe, expect, test } from "bun:test";

import { DESIGN_SECTION_KINDS } from "@/server/domain/design-sections";
import { REVIEW_ASPECTS } from "@/server/domain/review-aspect";
import {
  designMethodsIn,
  isBlankMethod,
  METHOD_MAX_LENGTH,
  METHOD_NAMES,
  methodProblem,
  REVIEW_METHOD_MAX_LENGTH,
  reviewMethodOf,
} from "@/server/domain/stage-methods";

describe("METHOD_NAMES", () => {
  test("has a file for every stage, section of a design and aspect of a review", () => {
    expect(METHOD_NAMES.join(" ")).toBe(
      [
        "afk-requirements.md",
        "afk-design.md",
        ...DESIGN_SECTION_KINDS.map((kind) => `afk-design-${kind}.md`),
        "afk-implement.md",
        ...REVIEW_ASPECTS.map((aspect) => `afk-review-${aspect}.md`),
      ].join(" "),
    );
  });
});

describe("methodProblem", () => {
  test("lets a known name through up to the limit", () => {
    expect(
      methodProblem({
        name: "afk-design-data.md",
        content: "x".repeat(METHOD_MAX_LENGTH),
      }),
    ).toBeUndefined();
  });

  test("counts what a person sees as one character once", () => {
    expect(
      methodProblem({
        name: "afk-design-data.md",
        content: "👨‍👩‍👧".repeat(METHOD_MAX_LENGTH),
      }),
    ).toBeUndefined();
  });

  test("refuses a file that is longer than the limit", () => {
    expect(
      methodProblem({
        name: "afk-design-data.md",
        content: "x".repeat(METHOD_MAX_LENGTH + 1),
      }),
    ).toBe("method_too_long");
  });

  test.each([
    [REVIEW_METHOD_MAX_LENGTH, undefined],
    [REVIEW_METHOD_MAX_LENGTH + 1, "method_too_long" as const],
  ])(
    "holds the method of a review to a shorter limit (%i)",
    (length, problem) => {
      expect(
        methodProblem({
          name: "afk-review-security.md",
          content: "x".repeat(length),
        }),
      ).toBe(problem);
    },
  );

  test.each([
    "afk-design.md.bak",
    "afk-design-datas.md",
    "AFK-design-data.md",
    "design-data.md",
    "README.md",
  ])("refuses %s, which replaces nothing", (name) => {
    expect(methodProblem({ name, content: "x" })).toBe("unknown_method");
  });
});

describe("isBlankMethod", () => {
  test.each([
    ["", true],
    [" \n\t", true],
    ["- Ask who reads it.", false],
  ])("answers for %j", (content, blank) => {
    expect(isBlankMethod({ name: "afk-design-data.md", content })).toBe(blank);
  });
});

describe("designMethodsIn", () => {
  test("points at the files of the sections that have one", () => {
    expect(
      designMethodsIn("/runs/1/ext", [
        { name: "afk-design-screen.md", content: "x" },
        { name: "afk-design-data.md", content: "x" },
      ]),
    ).toEqual({
      screen: "/runs/1/ext/methods/afk-design-screen.md",
      data: "/runs/1/ext/methods/afk-design-data.md",
    });
  });
});

describe("reviewMethodOf", () => {
  const methods = [
    { name: "afk-review-security.md", content: "Look at keys." },
  ];

  test("gives the text of the aspect", () => {
    expect(reviewMethodOf("security", methods)).toBe("Look at keys.");
  });

  test("gives nothing for an aspect without a file", () => {
    expect(reviewMethodOf("impact", methods)).toBeUndefined();
  });
});
