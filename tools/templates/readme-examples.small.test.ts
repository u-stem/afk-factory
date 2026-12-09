import { describe, expect, test } from "bun:test";

import { readmeExamples } from "./readme-examples";

describe("readmeExamples", () => {
  test("takes a code block whose line before it names the path", () => {
    const markdown = [
      "`mcp.json` の例です。",
      "",
      "```json",
      '{ "mcpServers": {} }',
      "```",
      "",
    ].join("\n");

    expect(readmeExamples(markdown)).toEqual([
      { path: "mcp.json", content: '{ "mcpServers": {} }\n' },
    ]);
  });

  test("takes a code block that follows the line without a blank line", () => {
    const markdown = ["`a.md` の例です。", "```", "text", "```"].join("\n");

    expect(readmeExamples(markdown)).toEqual([
      { path: "a.md", content: "text\n" },
    ]);
  });

  test("keeps the lines of a block as they are, blank lines too", () => {
    const markdown = [
      "`a.md` の例です。",
      "",
      "```markdown",
      "# Title",
      "",
      "body",
      "```",
    ].join("\n");

    expect(readmeExamples(markdown)).toEqual([
      { path: "a.md", content: "# Title\n\nbody\n" },
    ]);
  });

  test("skips a code block that no line names", () => {
    const markdown = ["説明です。", "", "```sh", "git status", "```"].join(
      "\n",
    );

    expect(readmeExamples(markdown)).toEqual([]);
  });

  test("does not let the line before an unnamed block name the next one", () => {
    const markdown = [
      "`a.md` の例です。",
      "",
      "```",
      "first",
      "```",
      "",
      "```",
      "second",
      "```",
    ].join("\n");

    expect(readmeExamples(markdown).map(({ path }) => path)).toEqual(["a.md"]);
  });

  test("closes a block only with a fence as long as the opening one", () => {
    const markdown = [
      "`a.md` の例です。",
      "",
      "````markdown",
      "```",
      "inner",
      "```",
      "````",
    ].join("\n");

    expect(readmeExamples(markdown)).toEqual([
      { path: "a.md", content: "```\ninner\n```\n" },
    ]);
  });

  test("does not read a naming line inside a block", () => {
    const markdown = [
      "```markdown",
      "`a.md` の例です。",
      "```",
      "",
      "```json",
      "{}",
      "```",
    ].join("\n");

    expect(readmeExamples(markdown)).toEqual([]);
  });

  test("returns the examples in the order of the document", () => {
    const markdown = [
      "`b.md` の例です。",
      "```",
      "b",
      "```",
      "`a.md` の例です。",
      "```",
      "a",
      "```",
    ].join("\n");

    expect(readmeExamples(markdown).map(({ path }) => path)).toEqual([
      "b.md",
      "a.md",
    ]);
  });

  test("reads a block that is not closed up to the end of the document", () => {
    const markdown = ["`a.md` の例です。", "```", "text"].join("\n");

    expect(readmeExamples(markdown)).toEqual([
      { path: "a.md", content: "text\n" },
    ]);
  });
});
