import { describe, expect, test } from "bun:test";

import {
  isSecondarySessionRole,
  launchLabelOfRole,
} from "@/server/domain/run-session";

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

describe("launchLabelOfRole", () => {
  test("names the launches of the pre review after the review before the pull request", () => {
    expect(launchLabelOfRole("pre_review")).toBe("pre_reviewing");
  });
});
