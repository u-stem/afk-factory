import { describe, expect, test } from "bun:test";

import type { ExpectedInit } from "@/server/domain/extension";
import {
  canShareTools,
  GUARDED_READ_TOOLS,
  READ_GUARD_MINIMUM_VERSION,
  sharedExpected,
  supportsReadGuard,
} from "@/server/domain/read-guard";

const EXPECTED: ExpectedInit = {
  tools: ["Task", "Bash", "Read"],
  disallowedTools: ["Bash(gh:*)"],
  mcpServers: ["afk-github"],
  pluginName: "afk",
  skills: [],
  agents: [],
  permissionMode: "bypassPermissions",
};

describe("GUARDED_READ_TOOLS", () => {
  test("holds only the tools that read files and GitHub, and the one that loads tools", () => {
    expect(GUARDED_READ_TOOLS).toEqual([
      "Read",
      "Grep",
      "Glob",
      "ToolSearch",
      "mcp__afk-github__list_pull_requests",
      "mcp__afk-github__get_pull_request",
      "mcp__afk-github__get_pull_request_diff",
      "mcp__afk-github__list_issues",
      "mcp__afk-github__get_issue",
    ]);
  });
});

describe("supportsReadGuard", () => {
  test.each([
    [READ_GUARD_MINIMUM_VERSION],
    ["2.1.295"],
    ["2.1.354"],
    ["2.1.1000"],
    ["2.10.0"],
    ["10.0.0"],
    ["2.2.0"],
    ["3.0.0"],
  ])("accepts %s", (version) => {
    expect(supportsReadGuard(version)).toBe(true);
  });

  test.each([
    ["2.1.294"],
    ["2.0.999"],
    ["1.9.999"],
    ["2.1.295-beta"],
    ["2.1"],
    ["latest"],
    [null],
  ])("refuses %p", (version) => {
    expect(supportsReadGuard(version)).toBe(false);
  });
});

describe("canShareTools", () => {
  test("is true when the only server reads GitHub and there are no hooks", () => {
    const record = [
      { kind: "skill", name: "deploy", stage: "product", sha: "abc" },
    ] as const;

    expect(canShareTools({ expected: EXPECTED, record })).toBe(true);
  });

  test("is false when the product extension has hooks", () => {
    const record = [
      {
        kind: "hooks",
        name: "hooks/hooks.json",
        stage: "product",
        sha: "abc",
      },
    ] as const;

    expect(canShareTools({ expected: EXPECTED, record })).toBe(false);
  });

  test("is false when there is another MCP server", () => {
    const expected = { mcpServers: ["afk-github", "docs"] };

    expect(canShareTools({ expected, record: [] })).toBe(false);
  });
});

describe("sharedExpected", () => {
  test("adds the tools to read that the work launch does not have", () => {
    expect(sharedExpected(EXPECTED).tools).toEqual([
      "Task",
      "Bash",
      "Read",
      "Grep",
      "Glob",
    ]);
  });

  test("keeps the rest of the values", () => {
    expect(sharedExpected(EXPECTED)).toEqual({
      ...EXPECTED,
      tools: expect.any(Array),
    });
  });
});
