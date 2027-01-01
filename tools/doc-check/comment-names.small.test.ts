import { describe, expect, test } from "bun:test";

import { missingNames, readSource, wordsIn } from "./comment-names";

// `text` のコメントが、名前として挙げたもの。
function namesOf(text: string): string[] {
  return readSource({ path: "src/a.ts", text }).names.map(({ name }) => name);
}

describe("readSource", () => {
  test.each([
    ["camel case", "// `oldName` を呼ぶ", "oldName"],
    ["Pascal case", "/** `OldType` の値。 */", "OldType"],
    ["a constant", "// `OLD_LIMIT` まで", "OLD_LIMIT"],
    ["a call", "// `oldName()` を呼ぶ", "oldName"],
  ])("reads a name quoted in a comment (%s)", (_case, text, name) => {
    expect(namesOf(text)).toEqual([name]);
  });

  test.each([
    ["a plain word", "// `label` を付ける"],
    ["a file name", "// `oldName.ts` にある"],
    ["an expression", "// `a.oldName` を読む"],
    ["a name without backquotes", "// oldName を呼ぶ"],
  ])("leaves out %s", (_case, text) => {
    expect(namesOf(text)).toEqual([]);
  });

  test("tells the line of a name in a block comment", () => {
    const text = "const a = 1;\n/**\n * `oldName` を呼ぶ。\n */\n";

    expect(readSource({ path: "src/a.ts", text }).names[0]?.line).toBe(3);
  });

  test("does not take a name in a comment for a word of the code", () => {
    const { words } = readSource({
      path: "src/a.ts",
      text: "const a = 1; // `oldName`",
    });

    expect(words).not.toContain("oldName");
  });

  test("keeps the code after a string that looks like the start of a comment", () => {
    const { words } = readSource({
      path: "src/a.ts",
      text: 'const glob = "**/*";\nconst keptName = 1; /* c */',
    });

    expect(words).toContain("keptName");
  });

  test("reads a comment between JSX tags", () => {
    const text = "const a = <p>{/* `oldName` */}</p>;";

    expect(namesOf(text)).toEqual(["oldName"]);
  });

  test("does not take an address in a template for a comment", () => {
    const { words } = readSource({
      path: "src/a.ts",
      text: "const url = `https://${keptName}/a`;",
    });

    expect(words).toContain("keptName");
  });
});

describe("missingNames", () => {
  const at = (name: string) => ({ path: "src/a.ts", line: 1, name });

  test("returns a name that the code does not have", () => {
    expect(missingNames([at("oldName")], new Set(["newName"]))).toEqual([
      at("oldName"),
    ]);
  });

  test("passes a name that the code has", () => {
    expect(missingNames([at("newName")], new Set(["newName"]))).toEqual([]);
  });

  test("passes a prefix that a word of the code starts with", () => {
    expect(missingNames([at("wait_")], new Set(["wait_label"]))).toEqual([]);
  });

  test("returns a prefix that no word of the code starts with", () => {
    expect(missingNames([at("wait_")], new Set(["waiting"]))).toEqual([
      at("wait_"),
    ]);
  });
});

describe("wordsIn", () => {
  test("splits a text into the words that can be names", () => {
    expect(wordsIn('{ "old_name": "$value-1" }')).toEqual([
      "old_name",
      "$value",
    ]);
  });
});
