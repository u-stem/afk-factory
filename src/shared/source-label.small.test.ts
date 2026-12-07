import { describe, expect, test } from "bun:test";

import { sourceLabel } from "@/shared/source-label";

describe("sourceLabel", () => {
  test.each([
    ["screen", "ui", null],
    ["MCP", "mcp", "MCP"],
    ["CLI", "cli", "CLI"],
  ] as const)("names the entry (%s)", (_case, source, label) => {
    expect(sourceLabel(source)).toBe(label);
  });
});
