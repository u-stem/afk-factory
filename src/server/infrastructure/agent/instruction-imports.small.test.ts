import { describe, expect, test } from "bun:test";

import { countInstructionImports } from "@/server/infrastructure/agent/instruction-imports";

describe("countInstructionImports", () => {
  test.each([
    ["a file in the home folder", "@~/.claude/shared/rules.md"],
    ["a home path without an extension", "@~/rules"],
    ["an absolute path", "@/opt/shared/rules.md"],
    ["a path from the folder above", "@../shared/rules"],
    ["a path from the same folder", "@./rules"],
    ["a file in a folder", "@docs/rules.md"],
    ["a file in a scoped package", "@node_modules/@acme/rules/CLAUDE.md"],
    [
      "a path after a comment mark in code",
      "`<!--` starts a comment.\n\n@docs/rules.md",
    ],
    ["a path after an escaped comment mark", String.raw`\<!-- @docs/rules.md`],
    ["a file that is not a document", "@src/schema.sql"],
    ["a file next to the instructions", "@AGENTS.md"],
    ["a path with an escaped space", String.raw`@docs/my\ rules.md`],
    ["a path with a heading", "@docs/rules.md#style"],
    ["a path in a sentence", "決まりは @docs/rules.md を読む"],
    ["a path at the end of a sentence", "See @docs/rules.md."],
    ["a path in a list", "- @docs/rules.md"],
    ["a path in a quote", "> @docs/rules.md"],
    ["a path in bold", "**@docs/rules.md**"],
    ["a path after a byte order mark", "\uFEFF@docs/rules.md"],
    ["a path in an HTML block", "<div>\n@docs/rules.md\n</div>"],
  ])("counts %s", (_name, text) => {
    expect(countInstructionImports(text)).toBe(1);
  });

  test.each([
    ["an empty file", ""],
    ["a mail address", "Ask taro@example.md or <mailto:taro@example.md>"],
    ["a name", "Ask @taro."],
    ["a name with a dot", "Ask @taro.yamada"],
    ["a team", "Ask @acme/reviewers."],
    ["a package", "Use @sugara/api"],
    ["a package with a version", "Use @acme/chart@next.js"],
    ["a package with a dot in its name", "Use @types/socket.io-client"],
    ["a name that starts like an extension", "Ask @john.mdavis"],
    ["a file without a folder that is not a document", "@schema.sql"],
    ["a path alias", "Use @/components/ui"],
    ["an at sign alone", "a @ b"],
    ["an escaped at sign", String.raw`\@docs/rules.md`],
    ["inline code", "`bun run --filter @sugara/api test @docs/rules.md x`"],
    ["inline code over two lines", "`a\n@docs/rules.md b`"],
    ["a path right after inline code", "`a`@docs/rules.md"],
    ["a fenced code block", "```sh\n@docs/rules.md\n```"],
    ["a fenced code block with tildes", "~~~\n@docs/rules.md\n~~~"],
    ["a fenced code block in a list", "- a\n  ```\n  @docs/rules.md\n  ```"],
    ["an indented code block", "a\n\n    @docs/rules.md"],
    ["an HTML comment", "<!-- see @docs/rules.md -->"],
    ["an HTML comment that is not closed", "<!--\n@docs/rules.md"],
    [
      "an HTML comment in the middle of a block",
      "A paragraph before the block.\n\n<div>\nA long line before the comment.\n<!-- @docs/rules.md -->\n</div>",
    ],
    ["code after a byte order mark", "\uFEFF`a @docs/rules.md`"],
  ])("does not count %s", (_name, text) => {
    expect(countInstructionImports(text)).toBe(0);
  });

  test("counts every import outside code", () => {
    const text = [
      "@~/.claude/a.md",
      "@~/.claude/b.md",
      "",
      "`@docs/hidden.md` and @docs/c.md",
      "",
      "```",
      "@docs/hidden.md",
      "```",
      "",
      "@docs/c.md",
    ].join("\r\n");

    expect(countInstructionImports(text)).toBe(4);
  });
});
