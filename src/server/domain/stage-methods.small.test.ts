import { describe, expect, test } from "bun:test";

import { DESIGN_SECTION_KINDS } from "@/server/domain/design-sections";
import {
  designMethodsIn,
  isBlankMethod,
  METHOD_MAX_LENGTH,
  METHOD_NAMES,
  methodProblem,
} from "@/server/domain/stage-methods";

describe("METHOD_NAMES", () => {
  test("has a file for every section of a design", () => {
    expect(METHOD_NAMES.join(" ")).toBe(
      DESIGN_SECTION_KINDS.map((kind) => `afk-design-${kind}.md`).join(" "),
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
