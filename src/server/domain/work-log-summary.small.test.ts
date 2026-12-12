import { describe, expect, test } from "bun:test";

import {
  summarizeToolInput,
  SUMMARY_MAX,
} from "@/server/domain/work-log-summary";

describe("summarizeToolInput", () => {
  test.each<[string, string, unknown, { text: string; mono: boolean } | null]>([
    [
      "Bash with a description",
      "Bash",
      { command: "ls -la", description: "List the files" },
      { text: "List the files", mono: false },
    ],
    [
      "Bash without a description",
      "Bash",
      { command: "ls -la" },
      { text: "ls -la", mono: true },
    ],
    [
      "Bash with an empty description",
      "Bash",
      { command: "ls -la", description: "  " },
      { text: "ls -la", mono: true },
    ],
    [
      "Bash with a description that is not a string",
      "Bash",
      { command: "ls -la", description: 7 },
      { text: "ls -la", mono: true },
    ],
    ["Bash with neither", "Bash", { timeout: 5 }, null],
    [
      "Read",
      "Read",
      { file_path: "src/a.ts", limit: 5 },
      { text: "src/a.ts", mono: true },
    ],
    [
      "Edit",
      "Edit",
      { file_path: "src/a.ts", old_string: "a", new_string: "b" },
      { text: "src/a.ts", mono: true },
    ],
    [
      "Write",
      "Write",
      { file_path: "src/a.ts", content: "x" },
      { text: "src/a.ts", mono: true },
    ],
    [
      "NotebookEdit with a notebook path",
      "NotebookEdit",
      { notebook_path: "a.ipynb", new_source: "x" },
      { text: "a.ipynb", mono: true },
    ],
    [
      "Grep",
      "Grep",
      { pattern: "foo.*bar", path: "src" },
      { text: "foo.*bar", mono: true },
    ],
    [
      "Glob",
      "Glob",
      { pattern: "src/**/*.ts" },
      {
        text: "src/**/*.ts",
        mono: true,
      },
    ],
    [
      "Task",
      "Task",
      { description: "Find the tests", subagent_type: "Explore" },
      { text: "Find the tests", mono: false },
    ],
    [
      "Agent",
      "Agent",
      { description: "Find the tests", prompt: "long" },
      { text: "Find the tests", mono: false },
    ],
    [
      "WebFetch",
      "WebFetch",
      { url: "https://example.com/a", prompt: "x" },
      { text: "https://example.com/a", mono: true },
    ],
    [
      "WebSearch",
      "WebSearch",
      { query: "bun sqlite" },
      { text: "bun sqlite", mono: false },
    ],
    [
      "Skill",
      "Skill",
      { skill: "review", args: "x" },
      { text: "review", mono: false },
    ],
    [
      "an unknown tool uses its first string value",
      "mcp__docs__search",
      { limit: 5, query: "hooks", extra: "y" },
      { text: "hooks", mono: false },
    ],
    [
      "an unknown tool skips blank strings",
      "Custom",
      { a: "  ", b: "second" },
      { text: "second", mono: false },
    ],
    ["an unknown tool without a string", "Custom", { n: 1 }, null],
    [
      "a known tool whose field is missing falls back to the first string",
      "Read",
      { path: "src/a.ts" },
      { text: "src/a.ts", mono: false },
    ],
    [
      "StructuredOutput uses its first string value",
      "StructuredOutput",
      { title: "feat: add a thing", body: "text" },
      { text: "feat: add a thing", mono: false },
    ],
  ])("%s", (_case, name, input, expected) => {
    expect(summarizeToolInput(name, input)).toEqual(expected);
  });

  test.each<[string, unknown]>([
    ["an array", ["a"]],
    ["a string", "ls"],
    ["a number", 7],
    ["null", null],
    ["undefined", undefined],
  ])("is null for %s as the input", (_case, input) => {
    expect(summarizeToolInput("Bash", input)).toBeNull();
  });

  test("does not take a name of the prototype as a known tool", () => {
    expect(summarizeToolInput("constructor", { a: "x" })).toEqual({
      text: "x",
      mono: false,
    });
  });

  test("takes the first non-blank line", () => {
    expect(
      summarizeToolInput("Bash", { command: "\n  cat > a <<'EOF'\nbody\nEOF" }),
    ).toEqual({ text: "cat > a <<'EOF'", mono: true });
  });

  test("turns a tab into a space", () => {
    expect(summarizeToolInput("Bash", { command: "a\tb" })).toEqual({
      text: "a b",
      mono: true,
    });
  });

  test("strips invisible characters", () => {
    expect(summarizeToolInput("Bash", { command: "a‮b" })).toEqual({
      text: "ab",
      mono: true,
    });
  });

  test("falls to the next field when the first is only invisible characters", () => {
    expect(
      summarizeToolInput("Bash", { description: "‮", command: "ls" }),
    ).toEqual({ text: "ls", mono: true });
  });

  test("cuts a long line with an ellipsis", () => {
    expect(
      summarizeToolInput("Bash", { command: "a".repeat(SUMMARY_MAX + 1) }),
    ).toEqual({ text: `${"a".repeat(SUMMARY_MAX)}…`, mono: true });
  });

  test("does not cut a line of exactly the maximum length", () => {
    expect(
      summarizeToolInput("Bash", { command: "a".repeat(SUMMARY_MAX) }),
    ).toEqual({ text: "a".repeat(SUMMARY_MAX), mono: true });
  });
});
