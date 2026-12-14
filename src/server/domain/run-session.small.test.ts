import { describe, expect, test } from "bun:test";

import { isSecondarySessionRole } from "@/server/domain/run-session";

describe("isSecondarySessionRole", () => {
  test("accepts a role of a secondary session", () => {
    expect(isSecondarySessionRole("pre_review")).toBe(true);
  });

  test.each([
    ["main session", "main"],
    ["unknown value", "reviewer"],
    ["empty string", ""],
  ])("rejects a value that is not a role (%s)", (_case, value) => {
    expect(isSecondarySessionRole(value)).toBe(false);
  });
});
