import { describe, expect, test } from "bun:test";

import type {
  ExtensionError,
  StageExtensions,
} from "@/server/domain/extension";
import {
  boundIssues,
  extensionIssueText,
  mergeErrorIssues,
} from "@/server/domain/extension-issue";

function stage(overrides: Partial<StageExtensions> = {}): StageExtensions {
  return {
    stage: "product",
    sha: "abc",
    instructions: [],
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

describe("boundIssues", () => {
  test("keeps issues up to the cap and counts the rest as omitted", () => {
    const issues = Array.from({ length: 7 }, (_, index) => ({
      file: `skills/s${index}`,
      problem: "missing_skill_file" as const,
    }));

    const bounded = boundIssues(issues);

    expect([bounded.items.length, bounded.omitted]).toEqual([5, 2]);
  });

  test("keeps the first issues in order", () => {
    const bounded = boundIssues([
      { file: "mcp.json", problem: "not_json" },
      { file: "settings.json", problem: "not_json" },
    ]);

    expect(bounded.items.map((issue) => issue.file)).toEqual([
      "mcp.json",
      "settings.json",
    ]);
  });

  test("cuts a long path so that a name chosen by the repository cannot grow the record", () => {
    const bounded = boundIssues([
      { file: `skills/${"a".repeat(500)}`, problem: "missing_skill_file" },
    ]);

    expect(bounded.items[0]?.file.length).toBe(200);
  });

  test("has nothing omitted when the issues fit", () => {
    expect(boundIssues([]).omitted).toBe(0);
  });
});

describe("extensionIssueText", () => {
  test("names the file and what is wrong", () => {
    expect(extensionIssueText({ file: "mcp.json", problem: "not_json" })).toBe(
      "mcp.json is not valid JSON",
    );
  });

  test.each([
    ["invalid_shape", "does not have the expected shape"],
    ["invalid_rule", "has a permissions rule that is not valid"],
    ["symlink", "is a symbolic link"],
    ["submodule", "is a submodule"],
    ["unreadable", "could not be read"],
    ["missing_skill_file", "has no SKILL.md"],
    ["missing_hooks_file", "has no hooks.json"],
    [
      "missing_hook_script",
      "calls a script it cannot find as a file under hooks/",
    ],
    ["unexpected_entry", "is not a part the extension reads"],
    ["not_a_folder", "is not a folder"],
    [
      "misspelled_name",
      "is spelled differently from the name the extension reads",
    ],
    ["reserved_name", "uses a name reserved by the factory"],
    [
      "colliding_name",
      "has a name that differs from another part only in case or form",
    ],
  ] as const)("describes %s", (problem, text) => {
    expect(extensionIssueText({ file: "x", problem })).toBe(`x ${text}`);
  });
});

describe("mergeErrorIssues", () => {
  test("points a reserved skill name at the skill folder of the stage", () => {
    const errors: ExtensionError[] = [
      { kind: "reserved_name", name: "initial-setup", stage: "product" },
    ];

    const issues = mergeErrorIssues(
      errors,
      stage({
        skills: [{ name: "Initial-Setup", source: "skills/Initial-Setup" }],
      }),
    );

    expect(issues).toEqual([
      { file: "skills/Initial-Setup", problem: "reserved_name" },
    ]);
  });

  test("points a reserved agent name at the agent file", () => {
    const issues = mergeErrorIssues(
      [{ kind: "reserved_name", name: "initial-setup", stage: "product" }],
      stage({
        agents: [{ name: "initial-setup", source: "agents/initial-setup.md" }],
      }),
    );

    expect(issues).toEqual([
      { file: "agents/initial-setup.md", problem: "reserved_name" },
    ]);
  });

  test("points a reserved MCP server name at mcp.json", () => {
    const issues = mergeErrorIssues(
      [{ kind: "reserved_name", name: "initial-setup", stage: "product" }],
      stage({ mcpServers: { "initial-setup": {} } }),
    );

    expect(issues).toEqual([{ file: "mcp.json", problem: "reserved_name" }]);
  });

  test("ignores a reserved name used by another stage", () => {
    const issues = mergeErrorIssues(
      [{ kind: "reserved_name", name: "initial-setup", stage: "repository" }],
      stage({ skills: [{ name: "initial-setup", source: "skills/x" }] }),
    );

    expect(issues).toEqual([]);
  });

  test("points both colliding skills of the stage at their folders", () => {
    const issues = mergeErrorIssues(
      [
        {
          kind: "colliding_names",
          name: "Foo",
          other: "foo",
          part: "skill",
          stage: "product",
          otherStage: "product",
        },
      ],
      stage({
        skills: [
          { name: "Foo", source: "skills/Foo" },
          { name: "foo", source: "skills/foo" },
        ],
      }),
    );

    expect(issues).toEqual([
      { file: "skills/Foo", problem: "colliding_name" },
      { file: "skills/foo", problem: "colliding_name" },
    ]);
  });

  test("points only at the part of this stage when the other one comes from another stage", () => {
    const issues = mergeErrorIssues(
      [
        {
          kind: "colliding_names",
          name: "Bar",
          other: "bar",
          part: "agent",
          stage: "product",
          otherStage: "repository",
        },
      ],
      stage({ agents: [{ name: "Bar", source: "agents/Bar.md" }] }),
    );

    expect(issues).toEqual([
      { file: "agents/Bar.md", problem: "colliding_name" },
    ]);
  });

  test("points at the later part when only that one comes from this stage", () => {
    const issues = mergeErrorIssues(
      [
        {
          kind: "colliding_names",
          name: "bar",
          other: "Bar",
          part: "agent",
          stage: "repository",
          otherStage: "product",
        },
      ],
      stage({ agents: [{ name: "Bar", source: "agents/Bar.md" }] }),
    );

    expect(issues).toEqual([
      { file: "agents/Bar.md", problem: "colliding_name" },
    ]);
  });

  test("has no issues when there is no error", () => {
    expect(mergeErrorIssues([], stage())).toEqual([]);
  });
});
