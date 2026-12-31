import { describe, expect, test } from "bun:test";

import {
  isSecondarySessionRole,
  launchLabelOfRole,
  launchPurposeOfRole,
} from "@/server/domain/run-session";

describe("isSecondarySessionRole", () => {
  test("accepts a role of a secondary session", () => {
    expect(isSecondarySessionRole("pre_review")).toBe(true);
  });

  test("accepts the role of the design", () => {
    expect(isSecondarySessionRole("design")).toBe(true);
  });

  test("accepts the role of the claim check", () => {
    expect(isSecondarySessionRole("claim_check")).toBe(true);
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

  test("names the launches of the design after the design phase", () => {
    expect(launchLabelOfRole("design")).toBe("designing");
  });

  test("names the launches of the claim check after the check of the claims", () => {
    expect(launchLabelOfRole("claim_check")).toBe("claim_checking");
  });

  test("names the launch of the overview after the drawing of the overview", () => {
    expect(launchLabelOfRole("design_overview")).toBe("drawing_overview");
  });
});

describe("launchPurposeOfRole", () => {
  test("runs the pre review as a review", () => {
    expect(launchPurposeOfRole("pre_review")).toBe("review");
  });

  test("runs the claim check as a review", () => {
    expect(launchPurposeOfRole("claim_check")).toBe("review");
  });

  test.each(["requirements", "design", "design_overview"] as const)(
    "runs the %s as a plan",
    (role) => {
      expect(launchPurposeOfRole(role)).toBe("plan");
    },
  );
});
