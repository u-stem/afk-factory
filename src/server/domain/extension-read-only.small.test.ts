import { describe, expect, test } from "bun:test";

import { AGENT_GITHUB_SERVER_NAME } from "@/server/domain/agent-github";
import {
  type ExpectedInit,
  instructionsOnly,
  type ProductStageExtensions,
  READ_ONLY_TOOLS,
  readOnlyExpected,
  type StageExtensions,
} from "@/server/domain/extension";

function expectedInit(overrides: Partial<ExpectedInit> = {}): ExpectedInit {
  return {
    tools: ["Read", "Edit", "Bash"],
    disallowedTools: ["Bash(rm:*)"],
    mcpServers: ["docs", AGENT_GITHUB_SERVER_NAME],
    pluginName: "afk",
    skills: ["lint"],
    agents: ["reviewer"],
    permissionMode: "bypassPermissions",
    ...overrides,
  };
}

function stage(overrides: Partial<StageExtensions> = {}): StageExtensions {
  return {
    stage: "product",
    sha: "def456",
    instructions: [{ name: "instructions.md", content: "product rules" }],
    skills: [{ name: "lint", source: "/x/skills/lint" }],
    agents: [{ name: "reviewer", source: "/x/agents/reviewer.md" }],
    mcpServers: { docs: { command: "docs" } },
    allow: ["Bash(bun test)"],
    deny: ["Bash(rm:*)"],
    reserved: ["lint"],
    skipped: ["skills/x was skipped"],
    ...overrides,
  };
}

// プロダクトの拡張の段は、フックの印を持てる。
function productStageWithHooks(): ProductStageExtensions {
  return { ...stage(), hooks: true };
}

describe("readOnlyExpected", () => {
  test("expects only the tools that read", () => {
    expect(readOnlyExpected(expectedInit()).tools).toEqual(READ_ONLY_TOOLS);
  });

  test("names the tools that read in the order of the arguments", () => {
    expect([...READ_ONLY_TOOLS]).toEqual(["Read", "Grep", "Glob"]);
  });

  test("expects only the server that reads GitHub", () => {
    expect(readOnlyExpected(expectedInit()).mcpServers).toEqual([
      AGENT_GITHUB_SERVER_NAME,
    ]);
  });

  test("expects no server when the run has none of the factory's", () => {
    expect(
      readOnlyExpected(expectedInit({ mcpServers: ["docs"] })).mcpServers,
    ).toEqual([]);
  });

  test("keeps the other values", () => {
    expect(readOnlyExpected(expectedInit())).toMatchObject({
      disallowedTools: ["Bash(rm:*)"],
      pluginName: "afk",
      skills: ["lint"],
      agents: ["reviewer"],
      permissionMode: "bypassPermissions",
    });
  });
});

describe("instructionsOnly", () => {
  test("keeps the instructions", () => {
    expect(instructionsOnly(stage()).instructions).toEqual([
      { name: "instructions.md", content: "product rules" },
    ]);
  });

  test("drops the skills and the agents", () => {
    expect(instructionsOnly(stage())).toMatchObject({ skills: [], agents: [] });
  });

  test("drops the servers and the rules of permission", () => {
    expect(instructionsOnly(stage())).toMatchObject({
      mcpServers: {},
      allow: [],
      deny: [],
    });
  });

  test("keeps the stage, the commit and the record of what was skipped", () => {
    expect(instructionsOnly(stage())).toMatchObject({
      stage: "product",
      sha: "def456",
      reserved: ["lint"],
      skipped: ["skills/x was skipped"],
    });
  });

  test("does not carry the mark of the hooks over", () => {
    expect(instructionsOnly(productStageWithHooks())).not.toHaveProperty(
      "hooks",
    );
  });
});
