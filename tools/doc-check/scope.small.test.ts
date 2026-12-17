import { describe, expect, test } from "bun:test";

import { fileMentions, sectionHeadings } from "./scope";

describe("sectionHeadings", () => {
  test("returns the second and third level headings with their level", () => {
    expect(sectionHeadings("# Title\n\n## A\n\n### B\n\n#### C\n")).toEqual([
      "## A",
      "### B",
    ]);
  });

  test("removes backticks from a heading", () => {
    expect(sectionHeadings("### Test (`src/a.test.ts`)\n")).toEqual([
      "### Test (src/a.test.ts)",
    ]);
  });

  test("ignores a heading in a code block", () => {
    expect(sectionHeadings("```\n## Not a heading\n```\n")).toEqual([]);
  });
});

describe("fileMentions", () => {
  test("returns a backticked file name with an extension", () => {
    expect(fileMentions("Edit `server/main.ts` and `knip.json`.")).toEqual([
      "server/main.ts",
      "knip.json",
    ]);
  });

  test("returns a dot file with an extension", () => {
    expect(fileMentions("See `.github/workflows/ci.yml`.")).toEqual([
      ".github/workflows/ci.yml",
    ]);
  });

  test("returns a file name once", () => {
    expect(fileMentions("`a.ts` and `a.ts`")).toEqual(["a.ts"]);
  });

  test.each([
    ["a folder", "`server/domain/`"],
    ["a placeholder", "`client/features/<name>/api/`"],
    ["a wildcard", "`*.test.*`"],
    ["a member access", "`import.meta.env`"],
    ["a command", "`bun run test`"],
  ])("ignores %s", (_case, text) => {
    expect(fileMentions(text)).toEqual([]);
  });

  test("ignores a name that is not in backticks", () => {
    expect(fileMentions("See server/main.ts.")).toEqual([]);
  });

  test("ignores a file name in a code block", () => {
    expect(fileMentions("```\n`a.ts`\n```\n")).toEqual([]);
  });
});
