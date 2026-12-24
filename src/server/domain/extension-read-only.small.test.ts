import { describe, expect, test } from "bun:test";

import { AGENT_GITHUB_SERVER_NAME } from "@/server/domain/agent-github";
import {
  type ExpectedInit,
  type InitEvent,
  initMismatches,
  instructionsOnly,
  type ProductStageExtensions,
  projectExtensionNames,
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

describe("projectExtensionNames", () => {
  test("takes the name of a skill from its folder", () => {
    expect(projectExtensionNames([".claude/skills/deploy/SKILL.md"])).toEqual([
      "deploy",
    ]);
  });

  test.each([
    [".claude/agents/reviewer.md", "reviewer"],
    [".claude/commands/ship.md", "ship"],
  ])("takes the name of %s from its file", (path, name) => {
    expect(projectExtensionNames([path])).toEqual([name]);
  });

  test("counts a name once", () => {
    expect(
      projectExtensionNames([
        ".claude/skills/deploy/SKILL.md",
        ".claude/skills/deploy/notes.md",
      ]),
    ).toEqual(["deploy"]);
  });

  test("leaves the other paths", () => {
    expect(
      projectExtensionNames([
        "src/index.ts",
        ".claude/settings.json",
        ".claude/agents/nested/deep.txt",
        "docs/.claude/skills/x/SKILL.md",
      ]),
    ).toEqual([]);
  });
});

describe("a project skill in a read-only run", () => {
  function init(overrides: Partial<InitEvent> = {}): InitEvent {
    return {
      tools: ["Read", "Grep", "Glob"],
      mcpServers: [AGENT_GITHUB_SERVER_NAME],
      plugins: ["afk"],
      skills: ["afk:lint", "debug"],
      agents: ["afk:reviewer", "Explore"],
      permissionMode: "bypassPermissions",
      ...overrides,
    };
  }

  function expected(projectNames: readonly string[]): ExpectedInit {
    return readOnlyExpected(
      expectedInit({ mcpServers: [AGENT_GITHUB_SERVER_NAME] }),
      projectNames,
    );
  }

  test("is not counted when the tree has none", () => {
    expect(initMismatches(init(), expected([]))).toEqual([]);
  });

  test("does not count a built-in skill that the tree did not add", () => {
    expect(initMismatches(init(), expected(["deploy"]))).toEqual([]);
  });

  test("counts a skill that the tree added", () => {
    expect(
      initMismatches(
        init({ skills: ["afk:lint", "debug", "deploy"] }),
        expected(["deploy"]),
      ),
    ).toEqual(["unexpected project skill: deploy"]);
  });

  test("counts an agent that the tree added", () => {
    expect(
      initMismatches(
        init({ agents: ["afk:reviewer", "Explore", "helper"] }),
        expected(["helper"]),
      ),
    ).toEqual(["unexpected project agent: helper"]);
  });

  test("does not count a plugin skill that has the same name", () => {
    expect(initMismatches(init(), expected(["lint"]))).toEqual([]);
  });

  test("is not checked in a run that does not ask for it", () => {
    expect(
      initMismatches(
        init({ skills: ["afk:lint", "debug", "deploy"] }),
        expectedInit({
          tools: READ_ONLY_TOOLS,
          mcpServers: [AGENT_GITHUB_SERVER_NAME],
        }),
      ),
    ).toEqual([]);
  });
});

describe("instructionsOnly", () => {
  test("keeps the instructions", () => {
    expect(instructionsOnly(stage()).instructions).toEqual([
      { name: "instructions.md", content: "product rules" },
    ]);
  });

  test("keeps the method files, which are only text", () => {
    const methods = [{ name: "afk-design-data.md", content: "x" }];

    expect(instructionsOnly(stage({ methods })).methods).toEqual(methods);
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
