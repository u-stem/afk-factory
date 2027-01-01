import { describe, expect, test } from "bun:test";

import {
  CLOSE_REASON_LABELS,
  CLOSE_REASONS,
  closedOverMcpLines,
} from "@/shared/close-reason-text";

describe("CLOSE_REASONS", () => {
  test("lists every reason that has a label, once", () => {
    const reasons: string[] = [...CLOSE_REASONS].sort();
    expect(reasons).toEqual(Object.keys(CLOSE_REASON_LABELS).sort());
  });
});

describe("closedOverMcpLines", () => {
  test("says that the pull request was closed over MCP", () => {
    expect(closedOverMcpLines({ closeEntry: "mcp" })).toEqual([
      "MCP から PR を閉じました。",
    ]);
  });

  test.each([
    ["closed on the screen", { closeEntry: "screen" as const }],
    ["closed on a phone", { closeEntry: "phone" as const }],
    ["not closed", { closeEntry: null }],
    ["without the field, from an older server", {}],
  ])("says nothing for a run %s", (_case, run) => {
    expect(closedOverMcpLines(run)).toEqual([]);
  });
});
