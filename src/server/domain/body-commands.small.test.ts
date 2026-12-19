import { describe, expect, test } from "bun:test";

import { verifiedCommands } from "@/server/domain/body-commands";

const TABLE = [
  "## 確認したこと",
  "",
  "| 確認内容 | 方法 | 結果 |",
  "| -------- | ---- | ---- |",
  "| 型 | `bunx tsc --noEmit` | 通った |",
  "| テスト | `bun run test:parallel` | 通った |",
].join("\n");

describe("verifiedCommands", () => {
  test("takes the commands in the cells of the table of the section", () => {
    expect(verifiedCommands(TABLE)).toEqual([
      "bunx tsc --noEmit",
      "bun run test:parallel",
    ]);
  });

  test("takes the commands in a list of the section", () => {
    expect(
      verifiedCommands(
        "## 確認したこと\n\n- `bun test src/a.test.ts` を流した",
      ),
    ).toEqual(["bun test src/a.test.ts"]);
  });

  test("leaves out the commands outside of the section", () => {
    expect(
      verifiedCommands("## 何を変えたか\n\n`bun dev` で試せます。\n\n" + TABLE),
    ).toEqual(["bunx tsc --noEmit", "bun run test:parallel"]);
  });

  test("returns nothing when the body has no such section", () => {
    expect(verifiedCommands("## 何を変えたか\n\n`bun test src/a.ts`")).toEqual(
      [],
    );
  });

  test("reads a heading that holds the words of the section", () => {
    expect(
      verifiedCommands("### 手元で確認したこと\n\n`git diff --stat`"),
    ).toEqual(["git diff --stat"]);
  });

  test("ends the section at the next heading of the same level", () => {
    expect(verifiedCommands(`${TABLE}\n\n## 詳細\n\n\`bun run e2e\``)).toEqual([
      "bunx tsc --noEmit",
      "bun run test:parallel",
    ]);
  });

  test("ends the section at a heading of a higher level", () => {
    expect(
      verifiedCommands("## 確認したこと\n\n# 別の話\n\n`bun run e2e`"),
    ).toEqual([]);
  });

  test("keeps a heading of a deeper level in the section", () => {
    expect(
      verifiedCommands("## 確認したこと\n\n### 手元\n\n`bun run e2e`"),
    ).toEqual(["bun run e2e"]);
  });

  test("starts the section again at a later heading with the words", () => {
    expect(
      verifiedCommands(
        "## 確認したこと\n\n`bun a1`\n\n## 詳細\n\n## 確認したこと\n\n`bun b1`",
      ),
    ).toEqual(["bun a1", "bun b1"]);
  });

  test("does not take a command in a comment", () => {
    expect(
      verifiedCommands("## 確認したこと\n\n<!-- `bun run e2e` を書く -->\n"),
    ).toEqual([]);
  });

  test("does not take a command after a comment that is not closed", () => {
    expect(verifiedCommands("## 確認したこと\n\n<!-- `bun run e2e`")).toEqual(
      [],
    );
  });

  test("does not take a command in a code fence", () => {
    expect(
      verifiedCommands("## 確認したこと\n\n```\n`bun run e2e`\n```\n"),
    ).toEqual([]);
  });

  test("takes a command after a code fence is closed", () => {
    expect(
      verifiedCommands("## 確認したこと\n\n~~~\nx\n~~~\n\n`bun run e2e`"),
    ).toEqual(["bun run e2e"]);
  });

  test("keeps a fence open when the closing line is shorter", () => {
    expect(
      verifiedCommands("## 確認したこと\n\n````\n```\n`bun run e2e`\n````"),
    ).toEqual([]);
  });

  test("does not read a heading in a code fence", () => {
    expect(
      verifiedCommands("## 確認したこと\n\n```\n## 別\n```\n\n`bun run e2e`"),
    ).toEqual(["bun run e2e"]);
  });

  test("reads the body whose line breaks are CRLF", () => {
    expect(
      verifiedCommands("## 確認したこと\r\n\r\n`bun run e2e`\r\n"),
    ).toEqual(["bun run e2e"]);
  });

  test("takes the content of a span that is wrapped in more backticks", () => {
    expect(verifiedCommands("## 確認したこと\n\n``bun run `x` ``")).toEqual([
      "bun run `x`",
    ]);
  });

  test("does not read a backtick after a backslash as the start of a span", () => {
    expect(verifiedCommands("## 確認したこと\n\n\\`bun run e2e\\`")).toEqual(
      [],
    );
  });

  test("does not take a span that is not closed", () => {
    expect(verifiedCommands("## 確認したこと\n\n`bun run e2e")).toEqual([]);
  });

  test("restores a pipe that is escaped in a cell of a table", () => {
    expect(
      verifiedCommands("## 確認したこと\n\n| a | `bun test \\| tail` |"),
    ).toEqual(["bun test | tail"]);
  });

  test("takes a command that has a prompt and an environment variable", () => {
    expect(
      verifiedCommands("## 確認したこと\n\n`$ COVERAGE=off bun test a.ts`"),
    ).toEqual(["$ COVERAGE=off bun test a.ts"]);
  });

  test("takes the same command once", () => {
    expect(
      verifiedCommands("## 確認したこと\n\n`bun test a` と `bun test a`"),
    ).toEqual(["bun test a"]);
  });

  test.each([
    ["a single word", "bun"],
    ["a path", "src/a.ts を変えた"],
    ["a word that starts with a capital", "Error: not found"],
    ["a word that starts with a digit", "200 OK"],
    ["a word with a colon", "exit: 0"],
    ["a path with a command word", "./node_modules/.bin/tsc -p ."],
    ["Japanese", "全部通った"],
  ])("does not take %s", (_case, span) => {
    expect(verifiedCommands(`## 確認したこと\n\n\`${span}\``)).toEqual([]);
  });

  test.each([
    ["a line that says it was not run", "- `bun run e2e` は実行していません"],
    ["a line that says it was not done yet", "- `bun run e2e` 未実施"],
    ["a line that says it is unchecked", "| 画面 | `bun run e2e` | 未確認 |"],
    [
      "a line that says it could not be run",
      "- `bun run e2e` は動かせませんでした。できません",
    ],
    ["a line that says it was skipped", "- `bun run e2e` はスキップ"],
    ["a line that asks to run it", "- `bun run e2e` を流してください"],
    [
      "a line in English that says it was not run",
      "- `bun run e2e` was not run",
    ],
  ])("does not take the commands of %s", (_case, line) => {
    expect(verifiedCommands(`## 確認したこと\n\n${line}`)).toEqual([]);
  });

  test("takes the commands of the next line after a line that says it was not run", () => {
    expect(
      verifiedCommands(
        "## 確認したこと\n\n- `bun run e2e` は実行していません\n- `bun test a.ts`",
      ),
    ).toEqual(["bun test a.ts"]);
  });

  test("removes the one space on each side of a span", () => {
    expect(verifiedCommands("## 確認したこと\n\n`` bun run e2e ``")).toEqual([
      "bun run e2e",
    ]);
  });

  test("does not take a span that holds only spaces", () => {
    expect(verifiedCommands("## 確認したこと\n\n`   `")).toEqual([]);
  });

  test("does not take a span that is longer than the limit", () => {
    expect(
      verifiedCommands(`## 確認したこと\n\n\`bun ${"a".repeat(300)}\``),
    ).toEqual([]);
  });

  test("takes the first 50 commands", () => {
    const lines = Array.from({ length: 60 }, (_, n) => `- \`bun run x${n}\``);

    expect(
      verifiedCommands(`## 確認したこと\n\n${lines.join("\n")}`),
    ).toHaveLength(50);
  });
});
