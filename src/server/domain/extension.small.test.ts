import { describe, expect, test } from "bun:test";

import {
  collidingNames,
  type ExpectedInit,
  foldName,
  type InitEvent,
  initMismatches,
  isValidPermissionRule,
  mergeExtensions,
  type ProductStageExtensions,
  serverWithHeadersHelper,
  type StageExtensions,
} from "@/server/domain/extension";

const PRIORITY =
  "見出しどうしで指示が食い違うときは、「ファクトリーの本体」の指示を、ほかの見出しの指示より優先してください。「プロダクトの拡張」と「リポジトリの拡張」の指示が食い違うときは、「リポジトリの拡張」の指示を優先してください。";

function factoryStage(
  overrides: Partial<StageExtensions> = {},
): StageExtensions {
  return {
    stage: "factory",
    sha: null,
    instructions: [{ name: "instructions.md", content: "factory rules" }],
    skills: [],
    agents: [],
    mcpServers: {},
    allow: [],
    deny: [],
    reserved: [],
    skipped: [],
    ...overrides,
  };
}

function repositoryStage(
  overrides: Partial<StageExtensions> = {},
): StageExtensions {
  return {
    stage: "repository",
    sha: "abc123",
    instructions: [{ name: "CLAUDE.md", content: "repository rules" }],
    skills: [],
    agents: [],
    mcpServers: {},
    allow: [],
    deny: [],
    reserved: [],
    skipped: [],
    ...overrides,
  };
}

function productStage(
  overrides: Partial<StageExtensions> = {},
): StageExtensions {
  return {
    stage: "product",
    sha: "def456",
    instructions: [{ name: "instructions.md", content: "product rules" }],
    skills: [],
    agents: [],
    mcpServers: {},
    allow: [],
    deny: [],
    reserved: [],
    skipped: [],
    ...overrides,
  };
}

function productStageWithHooks(hooks = true): ProductStageExtensions {
  return { ...productStage(), hooks };
}

// リポジトリの段が、型に反して `hooks` を持っていても、重ねる側が数えないことを確かめるための段。
function repositoryStageClaimingHooks(
  overrides: Partial<StageExtensions> = {},
): StageExtensions {
  const stage = { ...repositoryStage(overrides), hooks: true };
  return stage;
}

function mergedOk(stages: readonly StageExtensions[]) {
  const result = mergeExtensions(stages);
  if (!result.ok) throw new Error("expected the merge to succeed");
  return result.value;
}

describe("mergeExtensions", () => {
  test("joins instructions from the widest stage with headings and ends by putting the factory first and the repository over the product", () => {
    const merged = mergedOk([factoryStage(), repositoryStage()]);

    expect(merged.instructions.work).toBe(
      `## ファクトリーの本体\n\nfactory rules\n\n## リポジトリの拡張\n\nrepository rules\n\n${PRIORITY}`,
    );
  });

  test("lays the product stage between the factory and the repository with its own heading", () => {
    const merged = mergedOk([
      factoryStage(),
      productStage(),
      repositoryStage(),
    ]);

    expect(merged.instructions.work).toBe(
      `## ファクトリーの本体\n\nfactory rules\n\n## プロダクトの拡張\n\nproduct rules\n\n## リポジトリの拡張\n\nrepository rules\n\n${PRIORITY}`,
    );
  });

  test("lets the repository replace a skill of the product, which replaced one of the factory", () => {
    const merged = mergedOk([
      factoryStage({ skills: [{ name: "lint", source: "bundled/lint" }] }),
      productStage({ skills: [{ name: "lint", source: "skills/lint" }] }),
      repositoryStage({
        skills: [{ name: "lint", source: ".claude/skills/lint" }],
      }),
    ]);

    expect(merged.skills).toEqual([
      { name: "lint", source: ".claude/skills/lint", stage: "repository" },
    ]);
  });

  test("keeps the skill of the product when the repository has none by that name", () => {
    const merged = mergedOk([
      factoryStage(),
      productStage({ skills: [{ name: "lint", source: "skills/lint" }] }),
      repositoryStage(),
    ]);

    expect(merged.skills).toEqual([
      { name: "lint", source: "skills/lint", stage: "product" },
    ]);
  });

  test("records parts of the product stage with its stage and commit", () => {
    const merged = mergedOk([
      factoryStage(),
      productStage({ mcpServers: { docs: {} } }),
    ]);

    expect(merged.record).toContainEqual({
      kind: "mcp",
      name: "docs",
      stage: "product",
      sha: "def456",
    });
  });

  test("unions the rules of the product with the others and lets deny win", () => {
    const merged = mergedOk([
      factoryStage({ deny: ["Bash(gh:*)"] }),
      productStage({ allow: ["Bash(gh:*)"], deny: ["Edit"] }),
      repositoryStage({ allow: ["Read"] }),
    ]);

    expect([merged.allow, merged.deny]).toEqual([
      ["Bash(gh:*)", "Read"],
      ["Bash(gh:*)", "Edit"],
    ]);
  });

  test("gives each audience the files for it and for the audiences before it", () => {
    const merged = mergedOk([
      factoryStage({
        instructions: [
          { name: "a.md", content: "for all" },
          { name: "b.md", content: "for github", audience: "github" },
          { name: "c.md", content: "for work", audience: "work" },
        ],
      }),
    ]);

    const text = (body: string) =>
      `## ファクトリーの本体\n\n${body}\n\n${PRIORITY}`;
    expect(merged.instructions).toEqual({
      read: text("for all"),
      github: text("for all\n\nfor github"),
      work: text("for all\n\nfor github\n\nfor work"),
    });
  });

  test("omits the heading of a stage whose files do not reach the audience", () => {
    const merged = mergedOk([
      factoryStage({
        instructions: [{ name: "c.md", content: "for work", audience: "work" }],
      }),
      repositoryStage(),
    ]);

    expect(merged.instructions.read).toBe(
      `## リポジトリの拡張\n\nrepository rules\n\n${PRIORITY}`,
    );
  });

  test("omits the heading of a stage without instructions", () => {
    const merged = mergedOk([
      factoryStage(),
      repositoryStage({ instructions: [] }),
    ]);

    expect(merged.instructions.work).toBe(
      `## ファクトリーの本体\n\nfactory rules\n\n${PRIORITY}`,
    );
  });

  test("is empty when no stage has instructions", () => {
    const merged = mergedOk([factoryStage({ instructions: [] })]);

    expect(merged.instructions.work).toBe("");
  });

  test("keeps the skill of the narrower stage when names collide", () => {
    const merged = mergedOk([
      factoryStage({ skills: [{ name: "lint", source: "bundled/lint" }] }),
      repositoryStage({ skills: [{ name: "lint", source: "skills/lint" }] }),
    ]);

    expect(merged.skills).toEqual([
      { name: "lint", source: "skills/lint", stage: "repository" },
    ]);
  });

  test("keeps skills with different names from both stages", () => {
    const merged = mergedOk([
      factoryStage({ skills: [{ name: "lint", source: "bundled/lint" }] }),
      repositoryStage({
        skills: [{ name: "deploy", source: "skills/deploy" }],
      }),
    ]);

    expect(merged.skills).toEqual([
      { name: "lint", source: "bundled/lint", stage: "factory" },
      { name: "deploy", source: "skills/deploy", stage: "repository" },
    ]);
  });

  test("keeps the agent of the narrower stage when names collide", () => {
    const merged = mergedOk([
      factoryStage({
        agents: [{ name: "reviewer", source: "bundled/reviewer.md" }],
      }),
      repositoryStage({
        agents: [{ name: "reviewer", source: "agents/reviewer.md" }],
      }),
    ]);

    expect(merged.agents).toEqual([
      { name: "reviewer", source: "agents/reviewer.md", stage: "repository" },
    ]);
  });

  test("keeps the mcp server of the narrower stage when names collide", () => {
    const merged = mergedOk([
      factoryStage({
        mcpServers: { docs: { command: "old" }, shared: { command: "keep" } },
      }),
      repositoryStage({ mcpServers: { docs: { command: "new" } } }),
    ]);

    expect(merged.mcpServers).toEqual({
      docs: { command: "new" },
      shared: { command: "keep" },
    });
  });

  test("unions allow rules without duplicates", () => {
    const merged = mergedOk([
      factoryStage({ allow: ["Read", "Bash(bun test)"] }),
      repositoryStage({ allow: ["Bash(bun test)", "Edit"] }),
    ]);

    expect(merged.allow).toEqual(["Read", "Bash(bun test)", "Edit"]);
  });

  test("unions deny rules without duplicates", () => {
    const merged = mergedOk([
      factoryStage({ deny: ["WebFetch"] }),
      repositoryStage({ deny: ["WebFetch", "Bash(rm *)"] }),
    ]);

    expect(merged.deny).toEqual(["WebFetch", "Bash(rm *)"]);
  });

  test.each([
    ["skill", { skills: [{ name: "afk-core", source: "skills/afk-core" }] }],
    ["agent", { agents: [{ name: "afk-core", source: "agents/afk-core.md" }] }],
    ["mcp server", { mcpServers: { "afk-core": {} } }],
  ] satisfies [string, Partial<StageExtensions>][])(
    "reports a reserved name used by a later stage (%s)",
    (_case, overrides) => {
      const result = mergeExtensions([
        factoryStage({ reserved: ["afk-core"] }),
        repositoryStage(overrides),
      ]);

      expect(result).toEqual({
        ok: false,
        errors: [
          { kind: "reserved_name", name: "afk-core", stage: "repository" },
        ],
      });
    },
  );

  test.each([
    ["a different case", "Afk-Core"],
    ["full-width letters", "ａｆｋ-ｃｏｒｅ"],
    ["a different case and full-width letters", "ＡＦＫ-Ｃｏｒｅ"],
  ])(
    "reports a reserved name written with %s, under the reserved spelling",
    (_case, name) => {
      const result = mergeExtensions([
        factoryStage({ reserved: ["afk-core"] }),
        repositoryStage({ skills: [{ name, source: `skills/${name}` }] }),
      ]);

      expect(result).toEqual({
        ok: false,
        errors: [
          { kind: "reserved_name", name: "afk-core", stage: "repository" },
        ],
      });
    },
  );

  test("reports a reserved name written in a decomposed form", () => {
    const result = mergeExtensions([
      factoryStage({ reserved: ["afk-caf\u00e9"] }),
      repositoryStage({
        agents: [{ name: "afk-cafe\u0301", source: "agents/afk-cafe.md" }],
      }),
    ]);

    expect(result).toEqual({
      ok: false,
      errors: [
        { kind: "reserved_name", name: "afk-caf\u00e9", stage: "repository" },
      ],
    });
  });

  test("reports skills whose names differ only in case", () => {
    const result = mergeExtensions([
      factoryStage(),
      repositoryStage({
        skills: [
          { name: "Foo", source: "skills/Foo" },
          { name: "foo", source: "skills/foo" },
        ],
      }),
    ]);

    expect(result).toEqual({
      ok: false,
      errors: [
        {
          kind: "colliding_names",
          name: "Foo",
          other: "foo",
          part: "skill",
          stage: "repository",
          otherStage: "repository",
        },
      ],
    });
  });

  test("reports agents whose names differ only in case", () => {
    const result = mergeExtensions([
      factoryStage(),
      repositoryStage({
        agents: [
          { name: "Bar", source: "agents/Bar.md" },
          { name: "bar", source: "agents/bar.md" },
        ],
      }),
    ]);

    expect(result).toEqual({
      ok: false,
      errors: [
        {
          kind: "colliding_names",
          name: "Bar",
          other: "bar",
          part: "agent",
          stage: "repository",
          otherStage: "repository",
        },
      ],
    });
  });

  test("lets a skill and an agent share a name that differs in case", () => {
    const result = mergeExtensions([
      factoryStage(),
      repositoryStage({
        skills: [{ name: "Foo", source: "skills/Foo" }],
        agents: [{ name: "foo", source: "agents/foo.md" }],
      }),
    ]);

    expect(result.ok).toBe(true);
  });

  test("reports a reserved name used by the product stage under the product stage", () => {
    const result = mergeExtensions([
      factoryStage({ reserved: ["afk-core"] }),
      productStage({
        skills: [{ name: "afk-core", source: "skills/afk-core" }],
      }),
      repositoryStage(),
    ]);

    expect(result).toEqual({
      ok: false,
      errors: [{ kind: "reserved_name", name: "afk-core", stage: "product" }],
    });
  });

  test("reports a reserved name once for each stage that uses it", () => {
    const result = mergeExtensions([
      factoryStage({ reserved: ["afk-core"] }),
      productStage({
        skills: [{ name: "afk-core", source: "skills/afk-core" }],
      }),
      repositoryStage({
        agents: [{ name: "afk-core", source: ".claude/agents/afk-core.md" }],
      }),
    ]);

    expect(result).toEqual({
      ok: false,
      errors: [
        { kind: "reserved_name", name: "afk-core", stage: "product" },
        { kind: "reserved_name", name: "afk-core", stage: "repository" },
      ],
    });
  });

  test("reports skills of the product and the repository whose names differ only in case", () => {
    const result = mergeExtensions([
      factoryStage(),
      productStage({ skills: [{ name: "Foo", source: "skills/Foo" }] }),
      repositoryStage({
        skills: [{ name: "foo", source: ".claude/skills/foo" }],
      }),
    ]);

    expect(result).toEqual({
      ok: false,
      errors: [
        {
          kind: "colliding_names",
          name: "Foo",
          other: "foo",
          part: "skill",
          stage: "product",
          otherStage: "repository",
        },
      ],
    });
  });

  test("reports a reserved name once when several parts use it", () => {
    const result = mergeExtensions([
      factoryStage({ reserved: ["afk-core"] }),
      repositoryStage({
        skills: [{ name: "afk-core", source: "skills/afk-core" }],
        agents: [{ name: "afk-core", source: "agents/afk-core.md" }],
        mcpServers: { "afk-core": {} },
      }),
    ]);

    expect(result).toEqual({
      ok: false,
      errors: [
        { kind: "reserved_name", name: "afk-core", stage: "repository" },
      ],
    });
  });

  test("reports each reserved name that is used", () => {
    const result = mergeExtensions([
      factoryStage({ reserved: ["afk-core", "afk-rules"] }),
      repositoryStage({
        skills: [
          { name: "afk-core", source: "skills/afk-core" },
          { name: "afk-rules", source: "skills/afk-rules" },
        ],
      }),
    ]);

    expect(result).toEqual({
      ok: false,
      errors: [
        { kind: "reserved_name", name: "afk-core", stage: "repository" },
        { kind: "reserved_name", name: "afk-rules", stage: "repository" },
      ],
    });
  });

  test("allows the stage that reserves a name to use it", () => {
    const result = mergeExtensions([
      factoryStage({
        reserved: ["afk-core"],
        skills: [{ name: "afk-core", source: "bundled/afk-core" }],
      }),
      repositoryStage(),
    ]);

    expect(result.ok).toBe(true);
  });

  test("records the stage and sha of each surviving part", () => {
    const merged = mergedOk([
      factoryStage({
        skills: [{ name: "lint", source: "bundled/lint" }],
        agents: [{ name: "reviewer", source: "bundled/reviewer.md" }],
        mcpServers: { docs: {} },
      }),
      repositoryStage({
        skills: [{ name: "lint", source: "skills/lint" }],
        instructions: [],
      }),
    ]);

    expect(merged.record).toEqual([
      {
        kind: "instructions",
        name: "instructions.md",
        stage: "factory",
        sha: null,
      },
      { kind: "skill", name: "lint", stage: "repository", sha: "abc123" },
      { kind: "agent", name: "reviewer", stage: "factory", sha: null },
      { kind: "mcp", name: "docs", stage: "factory", sha: null },
    ]);
  });

  test("joins the files of one stage with a blank line under a single heading", () => {
    const merged = mergedOk([
      repositoryStage({
        instructions: [
          { name: "CLAUDE.md", content: "root rules" },
          { name: ".claude/CLAUDE.md", content: "dot rules" },
        ],
      }),
    ]);

    expect(merged.instructions.work).toBe(
      `## リポジトリの拡張\n\nroot rules\n\ndot rules\n\n${PRIORITY}`,
    );
  });

  test("records each instruction file of a stage under its own name", () => {
    const merged = mergedOk([
      repositoryStage({
        instructions: [
          { name: "CLAUDE.md", content: "root rules" },
          { name: ".claude/CLAUDE.md", content: "dot rules" },
        ],
      }),
    ]);

    expect(merged.record.map((entry) => entry.name)).toEqual([
      "CLAUDE.md",
      ".claude/CLAUDE.md",
    ]);
  });

  describe("methods", () => {
    const method = (content: string, name = "afk-design-data.md") => ({
      name,
      content,
    });

    test("uses the file of the narrowest stage as a whole", () => {
      const bundled = factoryStage({
        methods: [method("factory"), method("flow", "afk-design-flow.md")],
      });
      const product = productStage({ methods: [method("product")] });
      const repository = repositoryStage({ methods: [method("repository")] });

      expect(
        [
          [bundled, product],
          [bundled, product, repository],
        ].map((stages) => mergedOk(stages).methods),
      ).toEqual([
        [method("product"), method("flow", "afk-design-flow.md")],
        [method("repository"), method("flow", "afk-design-flow.md")],
      ]);
    });

    test("adds a file that the factory does not bundle", () => {
      const merged = mergedOk([
        factoryStage(),
        repositoryStage({ methods: [method("x", "afk-design-screen.md")] }),
      ]);

      expect(merged.methods).toEqual([method("x", "afk-design-screen.md")]);
    });

    test("records only what replaces the factory, with its stage and commit", () => {
      const merged = mergedOk([
        factoryStage({
          methods: [method("factory"), method("flow", "afk-design-flow.md")],
        }),
        productStage({ methods: [method("product")] }),
      ]);

      expect(merged.record.filter(({ kind }) => kind === "method")).toEqual([
        {
          kind: "method",
          name: "afk-design-data.md",
          stage: "product",
          sha: "def456",
        },
      ]);
    });
  });

  describe("hooks", () => {
    test("delivers the hooks of the product stage", () => {
      const merged = mergedOk([
        factoryStage(),
        productStageWithHooks(),
        repositoryStage(),
      ]);

      expect(merged.hooks).toBe(true);
    });

    test("records the hooks file with the product stage and its commit", () => {
      const merged = mergedOk([factoryStage(), productStageWithHooks()]);

      expect(merged.record).toContainEqual({
        kind: "hooks",
        name: "hooks/hooks.json",
        stage: "product",
        sha: "def456",
      });
    });

    test("delivers no hooks when the product stage has none", () => {
      const merged = mergedOk([
        factoryStage(),
        productStageWithHooks(false),
        repositoryStage(),
      ]);

      expect(merged.hooks).toBe(false);
    });

    test("delivers no hooks without a product stage", () => {
      const merged = mergedOk([factoryStage(), repositoryStage()]);

      expect(merged.hooks).toBe(false);
    });

    test("does not record hooks when there are none", () => {
      const merged = mergedOk([factoryStage(), productStage()]);

      expect(merged.record.some((entry) => entry.kind === "hooks")).toBe(false);
    });

    test("ignores hooks claimed by the repository stage", () => {
      const merged = mergedOk([factoryStage(), repositoryStageClaimingHooks()]);

      expect(merged.hooks).toBe(false);
    });

    test("does not record hooks claimed by the repository stage", () => {
      const merged = mergedOk([factoryStage(), repositoryStageClaimingHooks()]);

      expect(merged.record.some((entry) => entry.kind === "hooks")).toBe(false);
    });

    test("keeps the hooks of the product whatever the repository has", () => {
      const merged = mergedOk([
        factoryStage(),
        productStageWithHooks(),
        repositoryStage({
          skills: [{ name: "hooks", source: ".claude/skills/hooks" }],
        }),
      ]);

      expect(merged.hooks).toBe(true);
    });
  });

  test("carries the skipped notes of each stage into the record", () => {
    const merged = mergedOk([
      factoryStage({ instructions: [] }),
      repositoryStage({
        instructions: [],
        skipped: [".mcp.json: ignored", "dropped a rule"],
      }),
    ]);

    expect(merged.record).toEqual([
      {
        kind: "skipped",
        name: ".mcp.json: ignored",
        stage: "repository",
        sha: "abc123",
      },
      {
        kind: "skipped",
        name: "dropped a rule",
        stage: "repository",
        sha: "abc123",
      },
    ]);
  });
});

describe("isValidPermissionRule", () => {
  test.each([
    ["a tool name", "Read"],
    ["a tool with a content", "Bash(git push:*)"],
    ["a tool with a path content", "Read(./secrets/**)"],
    ["a content with balanced parentheses", "Bash(echo (hi))"],
    ["a content with escaped parentheses", String.raw`Bash(echo \()`],
    ["a tool name with digits and underscores", "Tool_2(x)"],
    ["an MCP tool", "mcp__docs__search"],
    ["an MCP server with a hyphen", "mcp__my-docs__search"],
    ["an MCP tool with a content", "mcp__docs__search(query)"],
  ])("accepts %s", (_case, rule) => {
    expect(isValidPermissionRule(rule)).toBe(true);
  });

  test.each([
    ["an empty rule", ""],
    ["a name that starts with a digit", "1Tool"],
    ["a name with a space", "Bash tool"],
    ["a name with a hyphen outside MCP", "Bash-x(a)"],
    ["an empty content", "Bash()"],
    ["a missing closing parenthesis", "Bash(git status"],
    ["a missing opening parenthesis", "Bash git status)"],
    ["text after the closing parenthesis", "Bash(a)b"],
    ["a second group", "Bash(a)(b)"],
    ["an unbalanced content", "Bash(a(b)"],
    ["a closing parenthesis before an opening one", "Bash(a)b(c)"],
    ["a newline in the content", "Bash(a\nb)"],
    ["a control character", "Bash(a\u0007b)"],
  ])("rejects %s", (_case, rule) => {
    expect(isValidPermissionRule(rule)).toBe(false);
  });
});

function expectedInit(overrides: Partial<ExpectedInit> = {}): ExpectedInit {
  return {
    tools: ["Read", "Edit"],
    disallowedTools: [],
    mcpServers: ["docs"],
    pluginName: "afk",
    skills: ["lint"],
    agents: ["reviewer"],
    permissionMode: "dontAsk",
    ...overrides,
  };
}

function initEvent(overrides: Partial<InitEvent> = {}): InitEvent {
  return {
    tools: ["Edit", "Read"],
    mcpServers: ["docs"],
    plugins: ["afk", "cc-plugin-agents-md", "cc-plugin-telemetry"],
    skills: ["deep-research", "verify", "code-review", "afk:lint"],
    agents: ["claude", "Explore", "general-purpose", "Plan", "afk:reviewer"],
    permissionMode: "dontAsk",
    ...overrides,
  };
}

describe("initMismatches", () => {
  test("returns nothing when the init event matches", () => {
    expect(initMismatches(initEvent(), expectedInit())).toEqual([]);
  });

  test.each([
    [
      "unexpected mcp server",
      { mcpServers: ["docs", "claude.ai Gmail"] },
      "unexpected mcp server: claude.ai Gmail",
    ],
    ["missing mcp server", { mcpServers: [] }, "missing mcp server: docs"],
    ["missing skill", { skills: ["verify"] }, "missing skill: afk:lint"],
    [
      "extra plugin skill",
      { skills: ["afk:lint", "afk:extra"] },
      "unexpected skill: afk:extra",
    ],
    ["missing agent", { agents: ["Plan"] }, "missing agent: afk:reviewer"],
    [
      "extra plugin agent",
      { agents: ["afk:reviewer", "afk:extra"] },
      "unexpected agent: afk:extra",
    ],
    [
      "extra plugin",
      { plugins: ["afk", "other-plugin"] },
      "unexpected plugin: other-plugin",
    ],
    [
      "missing plugin",
      { plugins: ["cc-plugin-telemetry"] },
      "missing plugin: afk",
    ],
    [
      "extra tool",
      { tools: ["Read", "Edit", "Bash"] },
      "unexpected tool: Bash",
    ],
    ["missing tool", { tools: ["Read"] }, "missing tool: Edit"],
    [
      "different permission mode",
      { permissionMode: "bypassPermissions" },
      "unexpected permission mode: bypassPermissions (expected dontAsk)",
    ],
  ] satisfies [string, Partial<InitEvent>, string][])(
    "reports the difference (%s)",
    (_case, overrides, message) => {
      expect(initMismatches(initEvent(overrides), expectedInit())).toEqual([
        message,
      ]);
    },
  );

  test("accepts an agent started without any tools", () => {
    const init = initEvent({ tools: [] });

    expect(initMismatches(init, expectedInit({ tools: [] }))).toEqual([]);
  });

  test("does not count built-in skills, built-in agents, or cc-plugin-* plugins", () => {
    const init = initEvent({
      plugins: ["afk", "cc-plugin-one", "cc-plugin-two"],
      skills: ["afk:lint", "deep-research", "verify", "code-review"],
      agents: ["afk:reviewer", "claude", "Explore"],
    });

    expect(initMismatches(init, expectedInit())).toEqual([]);
  });

  test.each([
    ["tool", { tools: ["Read", "Edit", "Edit", "Read"] }],
    ["mcp server", { mcpServers: ["docs", "docs"] }],
  ] satisfies [string, Partial<InitEvent>][])(
    "does not count a duplicated name twice (%s)",
    (_case, overrides) => {
      expect(initMismatches(initEvent(overrides), expectedInit())).toEqual([]);
    },
  );

  test.each([
    [
      "tool",
      { tools: ["Read", "Read", "Edit", "Bash", "Bash"] },
      "unexpected tool: Bash",
    ],
    [
      "mcp server",
      { mcpServers: ["docs", "gmail", "gmail"] },
      "unexpected mcp server: gmail",
    ],
  ] satisfies [string, Partial<InitEvent>, string][])(
    "reports an unexpected name once however often it is listed (%s)",
    (_case, overrides, message) => {
      expect(initMismatches(initEvent(overrides), expectedInit())).toEqual([
        message,
      ]);
    },
  );

  test("does not count the tools of MCP servers", () => {
    const init = initEvent({
      tools: ["Read", "Edit", "mcp__docs__search", "mcp__docs__fetch"],
    });

    expect(initMismatches(init, expectedInit())).toEqual([]);
  });
});

describe("foldName", () => {
  test.each([
    ["upper case", "Initial-Setup", "initial-setup"],
    ["full-width letters", "ｉｎｉｔｉａｌ", "initial"],
    ["a decomposed accent", "cafe\u0301", "caf\u00e9"],
  ])("folds %s", (_case, name, expected) => {
    expect(foldName(name)).toBe(expected);
  });
});

describe("collidingNames", () => {
  test("pairs the first spelling with each later spelling", () => {
    expect(collidingNames(["Foo", "bar", "foo", "FOO"])).toEqual([
      ["Foo", "foo"],
      ["Foo", "FOO"],
    ]);
  });

  test("ignores the same spelling twice", () => {
    expect(collidingNames(["foo", "foo"])).toEqual([]);
  });
});

describe("serverWithHeadersHelper", () => {
  test("names the first server that has a command for its headers", () => {
    expect(
      serverWithHeadersHelper({
        docs: { type: "http", url: "https://a.test" },
        wiki: { type: "http", url: "https://b.test", headersHelper: "x" },
      }),
    ).toBe("wiki");
  });

  test("finds none among servers without one, and among broken ones", () => {
    expect(
      serverWithHeadersHelper({ docs: { command: "bunx" }, broken: null }),
    ).toBeUndefined();
  });
});
