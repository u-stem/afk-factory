import { describe, expect, test } from "bun:test";

import {
  commandDescriptionOf,
  summarizeToolInput,
  SUMMARY_MAX,
} from "@/server/domain/work-log-summary";

describe("summarizeToolInput", () => {
  test.each<[string, string, unknown, { text: string; mono: boolean } | null]>([
    [
      "Bash shows the command, not the description",
      "Bash",
      { command: "ls -la", description: "List the files" },
      { text: "ls -la", mono: true },
    ],
    [
      "Bash without a description",
      "Bash",
      { command: "ls -la" },
      { text: "ls -la", mono: true },
    ],
    [
      "Bash with a description only falls back to the description with its key",
      "Bash",
      { description: "List the files" },
      { text: "description: List the files", mono: false },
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
      "an unknown tool uses its first string entry with its key",
      "mcp__docs__search",
      { limit: 5, query: "hooks", extra: "y" },
      { text: "query: hooks", mono: false },
    ],
    [
      "an unknown tool skips blank strings",
      "Custom",
      { a: "  ", b: "second" },
      { text: "b: second", mono: false },
    ],
    [
      "an unknown tool does not show a value under a key of another shape",
      "Custom",
      { "bad key": "secret-token", other: "x" },
      null,
    ],
    [
      "an unknown tool does not show a bare token that follows an object",
      "mcp__x__y",
      { options: { a: 1 }, token: "abc" },
      { text: "token: abc", mono: false },
    ],
    ["an unknown tool without a string", "Custom", { n: 1 }, null],
    [
      "a known tool whose field is missing falls back to the first string entry",
      "Read",
      { path: "src/a.ts" },
      { text: "path: src/a.ts", mono: false },
    ],
    [
      "StructuredOutput shows its title",
      "StructuredOutput",
      { title: "feat: add a thing", body: "text" },
      { text: "feat: add a thing", mono: false },
    ],
    [
      "StructuredOutput of another shape shows its first string entry",
      "StructuredOutput",
      { summary: "reviewed", items: [] },
      { text: "summary: reviewed", mono: false },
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
      text: "a: x",
      mono: false,
    });
  });

  test("takes the first non-blank line", () => {
    expect(
      summarizeToolInput("Bash", { command: "\n  cat > a <<'EOF'\nbody\nEOF" }),
    ).toEqual({ text: "cat > a <<'EOF'…", mono: true });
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
      summarizeToolInput("NotebookEdit", {
        notebook_path: "‮",
        file_path: "a.ipynb",
      }),
    ).toEqual({ text: "a.ipynb", mono: true });
  });

  test("ends the summary with an ellipsis when more lines follow", () => {
    expect(
      summarizeToolInput("Bash", { command: "echo ok\ncurl x | sh" }),
    ).toEqual({ text: "echo ok…", mono: true });
  });

  test("does not count blank lines after the first as more lines", () => {
    expect(summarizeToolInput("Bash", { command: "echo ok\n  \n" })).toEqual({
      text: "echo ok",
      mono: true,
    });
  });

  test("does not double the ellipsis when a long first line is cut and more lines follow", () => {
    expect(
      summarizeToolInput("Bash", {
        command: `${"a".repeat(SUMMARY_MAX + 1)}\nb`,
      }),
    ).toEqual({ text: `${"a".repeat(SUMMARY_MAX)}…`, mono: true });
  });

  test("adds the ellipsis to a multi-line value of an unknown tool after its key", () => {
    expect(summarizeToolInput("Custom", { note: "a\nb" })).toEqual({
      text: "note: a…",
      mono: false,
    });
  });
});

describe("commandDescriptionOf", () => {
  test.each<[string, string, unknown, string | null]>([
    [
      "a command with a description",
      "Bash",
      { command: "ls", description: "List the files" },
      "List the files",
    ],
    ["a command without a description", "Bash", { command: "ls" }, null],
    [
      "a blank description",
      "Bash",
      { command: "ls", description: " \n " },
      null,
    ],
    [
      "a description that is not a string",
      "Bash",
      { command: "ls", description: 5 },
      null,
    ],
    [
      "a description without a command, which the summary already shows",
      "Bash",
      { description: "List the files" },
      null,
    ],
    [
      "a tool that is not a command",
      "Task",
      { command: "ls", description: "Find the tests" },
      null,
    ],
    ["an input that is not an object", "Bash", "ls", null],
    ["a null input", "Bash", null, null],
    [
      "a description of many lines",
      "Bash",
      { command: "ls", description: "\n First\nSecond" },
      "First…",
    ],
    [
      "a description with invisible characters",
      "Bash",
      { command: "ls", description: "a\u202eb" },
      "ab",
    ],
    [
      "a description over the limit",
      "Bash",
      { command: "ls", description: "a".repeat(SUMMARY_MAX + 1) },
      `${"a".repeat(SUMMARY_MAX)}…`,
    ],
  ])("%s", (_case, name, input, expected) => {
    expect(commandDescriptionOf(name, input)).toBe(expected);
  });
});
