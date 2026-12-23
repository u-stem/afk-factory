import { describe, expect, test } from "bun:test";

import { type ComplexFunction, complexityProblems } from "./compare";

const PATH = "src/a.ts";

function found(...complexities: readonly number[]): ComplexFunction[] {
  return complexities.map((complexity, index) => ({
    path: PATH,
    line: index + 1,
    name: `function \`f${index}\``,
    complexity,
  }));
}

describe("complexityProblems", () => {
  test.each<[string, readonly number[]]>([
    ["in the recorded order", [30, 20]],
    ["in another order", [20, 30]],
  ])("accepts the recorded functions (%s)", (_case, complexities) => {
    expect(
      complexityProblems(found(...complexities), { [PATH]: [30, 20] }),
    ).toEqual([]);
  });

  test("lists the functions of a file that has a new one over the limit", () => {
    expect(complexityProblems(found(16, 30), { [PATH]: [30] })).toEqual([
      [
        "src/a.ts is more complex than recorded ([30]):",
        "  - line 2: function `f1` is 30",
        "  - line 1: function `f0` is 16",
      ].join("\n"),
    ]);
  });

  test.each<[string, readonly number[], readonly number[]]>([
    ["a file without a record", [16], []],
    ["a recorded function", [31, 20], [30, 20]],
    ["one function while another got simpler", [25, 21], [30, 20]],
  ])("refuses growth of %s", (_case, complexities, recorded) => {
    expect(
      complexityProblems(found(...complexities), { [PATH]: recorded }),
    ).toEqual([expect.stringContaining("is more complex than recorded")]);
  });

  test("asks to lower the record of a function that got simpler", () => {
    expect(complexityProblems(found(30, 18), { [PATH]: [30, 20] })).toEqual([
      'src/a.ts got simpler. Write this in tools/complexity/limits.ts: "src/a.ts": [30, 18],',
    ]);
  });

  test("asks to remove the record of a file with nothing over the limit", () => {
    expect(complexityProblems([], { [PATH]: [30] })).toEqual([
      "src/a.ts got simpler. Remove its line from tools/complexity/limits.ts.",
    ]);
  });
});
