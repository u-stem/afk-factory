import { describe, expect, test } from "bun:test";

import { issueReference, sourceLabel } from "@/shared/source-label";

describe("sourceLabel", () => {
  test.each([
    ["screen", "ui", null],
    ["MCP", "mcp", "MCP"],
    ["CLI", "cli", "CLI"],
    ["GitHub Issue", "github_issue", "GitHub の Issue"],
  ] as const)("names the entry (%s)", (_case, source, label) => {
    expect(sourceLabel(source)).toBe(label);
  });
});

describe("issueReference", () => {
  test("joins the repository and the number of the Issue", () => {
    expect(issueReference({ repository: "acme/blog", number: 12 })).toBe(
      "acme/blog#12",
    );
  });
});
