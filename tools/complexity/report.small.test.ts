import { describe, expect, test } from "bun:test";

import { parseReport } from "./report";

function output(message: string): string {
  return JSON.stringify({
    diagnostics: [
      { filename: "src/a.ts", message, labels: [{ span: { line: 7 } }] },
    ],
  });
}

describe("parseReport", () => {
  test.each([
    ["async function `post`", "async function `post`"],
    ["a function without a name", "function"],
  ])("reads the place and the complexity (%s)", (_case, name) => {
    expect(
      parseReport(
        output(`${name} has a complexity of 68. Maximum allowed is 15.`),
      ),
    ).toEqual([{ path: "src/a.ts", line: 7, name, complexity: 68 }]);
  });

  test("throws on a message that it does not know", () => {
    expect(() => parseReport(output("Unexpected token"))).toThrow(
      "Unexpected message of oxlint: Unexpected token",
    );
  });
});
