import { describe, expect, test } from "bun:test";

import { selectChecks } from "./select";

const LINT = { name: "lint", run: "lint" };
const TEST = { name: "test", run: "test" };
const BETTERLEAKS = { name: "betterleaks", run: "betterleaks" };

describe("selectChecks", () => {
  test("keeps every check but the tests and betterleaks", () => {
    const added = { name: "added-later", run: "added" };
    expect(selectChecks([LINT, TEST, BETTERLEAKS, added])).toEqual([
      LINT,
      added,
    ]);
  });

  test("refuses a config without an excluded name", () => {
    const renamed = { name: "unit", run: "test" };
    expect(() => selectChecks([LINT, renamed, BETTERLEAKS])).toThrow(
      "no check named test",
    );
  });
});
