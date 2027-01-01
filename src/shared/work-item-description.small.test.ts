import { describe, expect, test } from "bun:test";

import { hasDescription } from "@/shared/work-item-description";

describe("hasDescription", () => {
  test.each([
    ["a review", { kind: "review", source: "github_pull_request" }, false],
    ["an audit", { kind: "investigation", source: "audit" }, false],
    ["an investigation", { kind: "investigation", source: "ui" }, true],
    ["a feature", { kind: "feature", source: "github_issue" }, true],
  ] as const)("answers for %s", (_case, item, described) => {
    expect(hasDescription(item)).toBe(described);
  });
});
