import { describe, expect, test } from "bun:test";

import { outcomeLines } from "@/cli/setup/outcome";

describe("outcomeLines", () => {
  test.each([
    ["done", "  [完了] x"],
    ["ok", "  [済み] x"],
    ["needs", "  [要対応] x"],
    ["skipped", "  [省略] x"],
  ] as const)("labels the state %s", (state, line) => {
    expect(outcomeLines({ state, text: "x" })).toEqual([line]);
  });

  test("puts the next steps under the line, deeper", () => {
    expect(
      outcomeLines({ state: "needs", text: "x", next: ["a", "b"] }),
    ).toEqual(["  [要対応] x", "      a", "      b"]);
  });
});
