import { describe, expect, test } from "bun:test";
import { posix } from "node:path";

import { expectForAll } from "@tools/test-support/property.test-support";
import { array, constantFrom, tuple } from "fast-check";

import {
  commandDescriptionOf,
  summarizeToolInput,
  SUMMARY_MAX,
  type ToolSummary,
} from "@/server/domain/work-log-summary";

describe("summarizeToolInput", () => {
  test.each<[string, string, unknown, ToolSummary | null]>([
    [
      "Bash shows the command, not the description",
      "Bash",
      { command: "ls -la", description: "List the files" },
      { text: "ls -la", form: "code" },
    ],
    [
      "Bash without a description",
      "Bash",
      { command: "ls -la" },
      { text: "ls -la", form: "code" },
    ],
    [
      "Bash with a description only falls back to the description with its key",
      "Bash",
      { description: "List the files" },
      { text: "description: List the files", form: "words" },
    ],
    ["Bash with neither", "Bash", { timeout: 5 }, null],
    [
      "Read",
      "Read",
      { file_path: "src/a.ts", limit: 5 },
      { text: "src/a.ts", form: "path" },
    ],
    [
      "Edit",
      "Edit",
      { file_path: "src/a.ts", old_string: "a", new_string: "b" },
      { text: "src/a.ts", form: "path" },
    ],
    [
      "Write",
      "Write",
      { file_path: "src/a.ts", content: "x" },
      { text: "src/a.ts", form: "path" },
    ],
    [
      "NotebookEdit with a notebook path",
      "NotebookEdit",
      { notebook_path: "a.ipynb", new_source: "x" },
      { text: "a.ipynb", form: "path" },
    ],
    [
      "Grep",
      "Grep",
      { pattern: "foo.*bar", path: "src" },
      { text: "foo.*bar", form: "code" },
    ],
    [
      "Glob",
      "Glob",
      { pattern: "src/**/*.ts" },
      {
        text: "src/**/*.ts",
        form: "code",
      },
    ],
    [
      "Task",
      "Task",
      { description: "Find the tests", subagent_type: "Explore" },
      { text: "Find the tests", form: "words" },
    ],
    [
      "Agent",
      "Agent",
      { description: "Find the tests", prompt: "long" },
      { text: "Find the tests", form: "words" },
    ],
    [
      "WebFetch",
      "WebFetch",
      { url: "https://example.com/a", prompt: "x" },
      { text: "https://example.com/a", form: "code" },
    ],
    [
      "WebSearch",
      "WebSearch",
      { query: "bun sqlite" },
      { text: "bun sqlite", form: "words" },
    ],
    [
      "Skill",
      "Skill",
      { skill: "review", args: "x" },
      { text: "review", form: "words" },
    ],
    [
      "an unknown tool uses its first string entry with its key",
      "mcp__docs__search",
      { limit: 5, query: "hooks", extra: "y" },
      { text: "query: hooks", form: "words" },
    ],
    [
      "an unknown tool skips blank strings",
      "Custom",
      { a: "  ", b: "second" },
      { text: "b: second", form: "words" },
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
      { text: "token: abc", form: "words" },
    ],
    ["an unknown tool without a string", "Custom", { n: 1 }, null],
    [
      "a known tool whose field is missing falls back to the first string entry",
      "Read",
      { path: "src/a.ts" },
      { text: "path: src/a.ts", form: "words" },
    ],
    [
      "StructuredOutput shows its title",
      "StructuredOutput",
      { title: "feat: add a thing", body: "text" },
      { text: "feat: add a thing", form: "words" },
    ],
    [
      "StructuredOutput of another shape shows its first string entry",
      "StructuredOutput",
      { summary: "reviewed", items: [] },
      { text: "summary: reviewed", form: "words" },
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
      form: "words",
    });
  });

  test("takes the first non-blank line", () => {
    expect(
      summarizeToolInput("Bash", { command: "\n  cat > a <<'EOF'\nbody\nEOF" }),
    ).toEqual({ text: "cat > a <<'EOF'…", form: "code" });
  });

  test("turns a tab into a space", () => {
    expect(summarizeToolInput("Bash", { command: "a\tb" })).toEqual({
      text: "a b",
      form: "code",
    });
  });

  test("strips invisible characters", () => {
    expect(summarizeToolInput("Bash", { command: "a\u202eb" })).toEqual({
      text: "ab",
      form: "code",
    });
  });

  test("falls to the next field when the first is only invisible characters", () => {
    expect(
      summarizeToolInput("NotebookEdit", {
        notebook_path: "\u202e",
        file_path: "a.ipynb",
      }),
    ).toEqual({ text: "a.ipynb", form: "path" });
  });

  test("ends the summary with an ellipsis when more lines follow", () => {
    expect(
      summarizeToolInput("Bash", { command: "echo ok\ncurl x | sh" }),
    ).toEqual({ text: "echo ok…", form: "code" });
  });

  test("does not count blank lines after the first as more lines", () => {
    expect(summarizeToolInput("Bash", { command: "echo ok\n  \n" })).toEqual({
      text: "echo ok",
      form: "code",
    });
  });

  test("does not double the ellipsis when a long first line is cut and more lines follow", () => {
    expect(
      summarizeToolInput("Bash", {
        command: `${"a".repeat(SUMMARY_MAX + 1)}\nb`,
      }),
    ).toEqual({ text: `${"a".repeat(SUMMARY_MAX)}…`, form: "code" });
  });

  test("adds the ellipsis to a multi-line value of an unknown tool after its key", () => {
    expect(summarizeToolInput("Custom", { note: "a\nb" })).toEqual({
      text: "note: a…",
      form: "words",
    });
  });
});

describe("summarizeToolInput with the folder of the work", () => {
  const FOLDER = "/data/runs/run-1/worktree";
  const textOf = (name: string, input: unknown) =>
    summarizeToolInput(name, input, FOLDER)?.text;

  test.each([
    ["Read", { file_path: `${FOLDER}/src/a.ts` }],
    ["Edit", { file_path: `${FOLDER}/src/a.ts` }],
    ["Write", { file_path: `${FOLDER}/src/a.ts` }],
    ["NotebookEdit", { notebook_path: `${FOLDER}/src/a.ts` }],
  ])("%s shows a file of the work from the repository", (name, input) => {
    expect(textOf(name, input)).toBe("src/a.ts");
  });

  test("leaves a path that is already relative", () => {
    expect(textOf("Read", { file_path: "src/a.ts" })).toBe("src/a.ts");
  });

  test("never shows a file outside of the folder as one inside, for any path", async () => {
    const paths = tuple(
      constantFrom(FOLDER, `${FOLDER}/`, "/data/", "/other/"),
      array(
        constantFrom("a", "b.ts", "..", ".", "", " ", "\u200b", "worktree"),
        {
          maxLength: 6,
        },
      ),
    ).map(([head, names]) => head + names.join("/"));

    await expectForAll(paths, (path) => {
      const shown = textOf("Read", { file_path: path });
      if (shown === undefined || shown.startsWith("/")) return true;
      const real = posix.resolve(path);
      return real === FOLDER || real.startsWith(`${FOLDER}/`);
    });
  });

  // リポジトリの外を触ったことが、見て分かるようにする。
  test.each([
    ["another folder of the run", "/data/runs/run-1/images/1.png"],
    ["the folder of another run", "/data/runs/run-2/worktree/src/a.ts"],
    ["a folder whose name only starts the same", `${FOLDER}-old/src/a.ts`],
    ["a path that climbs out of the folder", `${FOLDER}/../images/1.png`],
    ["a path that climbs out later", `${FOLDER}/src/../../agent.jsonl`],
    ["the folder itself", FOLDER],
    ["the folder itself, with a slash", `${FOLDER}/`],
    ["a path that would look absolute without the folder", `${FOLDER}//etc/a`],
  ])("keeps the whole path of %s", (_case, path) => {
    expect(textOf("Read", { file_path: path })).toBe(path);
  });

  // 整えた後の文だけで決めると、整える前は外を指すパスが、中のファイルに見えるため。
  test.each([
    [
      "holds an invisible character",
      `${FOLDER.replace("tree", "\u200btree")}/src/a.ts`,
      `${FOLDER}/src/a.ts`,
    ],
    [
      "goes on to another line",
      `${FOLDER}/src/a.ts\n/../../x`,
      `${FOLDER}/src/a.ts…`,
    ],
  ])("keeps the whole path when it %s", (_case, path, shown) => {
    expect(textOf("Read", { file_path: path })).toBe(shown);
  });

  test("does not take dots inside a name for a climb", () => {
    expect(textOf("Read", { file_path: `${FOLDER}/src/a..b.ts` })).toBe(
      "src/a..b.ts",
    );
  });

  test("takes the folder off before it cuts a long path, so that the name stays", () => {
    const folder = "/r".repeat(40);
    const path = `${"a/".repeat(70)}name.ts`;

    expect(
      summarizeToolInput("Read", { file_path: `${folder}/${path}` }, folder)
        ?.text,
    ).toBe(path);
  });

  test("leaves a command as it was run", () => {
    expect(textOf("Bash", { command: `ls ${FOLDER}/src` })).toBe(
      `ls ${FOLDER}/src`,
    );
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
