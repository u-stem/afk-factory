import { describe, expect, test } from "bun:test";

import { selectChecks } from "./select";

const LINT = { name: "lint", run: "lint" };
const TEST = { name: "test", run: "test" };
const GITLEAKS = { name: "gitleaks", run: "gitleaks" };

describe("selectChecks", () => {
  test("keeps every check but the tests and gitleaks", () => {
    const added = { name: "added-later", run: "added" };
    expect(selectChecks([LINT, TEST, GITLEAKS, added])).toEqual([LINT, added]);
  });

  test("refuses a config without an excluded name", () => {
    const renamed = { name: "unit", run: "test" };
    expect(() => selectChecks([LINT, renamed, GITLEAKS])).toThrow(
      "no check named test",
    );
  });
});
