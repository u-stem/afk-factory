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

  test.each([
    ["a check that was not made", "- `bun run e2e` は確かめていない"],
    [
      "a check that was not made, in a polite form",
      "- `bun run e2e` は確かめていません",
    ],
    ["a run that did not happen", "- `bun run e2e` は実行しませんでした"],
    ["a run that was not possible", "- `bun run e2e` は動かせなかった"],
    ["a run that was left out", "- `bun run e2e` は実行せず"],
    ["a command that could not be run", "- `bun run e2e` は流せていない"],
    [
      "a command that could not be started",
      "- `bun run e2e` は動かせていません",
    ],
    [
      "a command that was not run, in a short form",
      "- `bun run e2e` は走らせてない",
    ],
    [
      "a command that was not run, with a longer verb",
      "- `bun run e2e` は走らせていません",
    ],
    ["a check that CI makes", "- `bun run e2e` は CI で確認します"],
    ["a check that CI runs", "- `bun run e2e` は CI が回す"],
    ["a run for later", "- `bun run e2e` はあとで流します"],
    ["a run that is planned", "- `bun run e2e` を流す予定"],
    ["a run that is not needed", "- `bun run e2e` は不要"],
    ["a command that was left out", "- `bun run e2e` は対象外"],
    ["English that says it was not verified", "- `bun run e2e` not verified"],
    [
      "English that says it could not be run",
      "- `bun run e2e` could not run here",
    ],
    ["English that says to do", "- TODO `bun run e2e`"],
    ["a plain no", "- `bun run e2e` ありません"],
  ])("does not take the commands of a line that says %s", (_case, line) => {
    expect(verifiedCommands(`## 確認したこと\n\n${line}`)).toEqual([]);
  });

  test("does not take the command of an item whose child item says it was not run", () => {
    expect(
      verifiedCommands("## 確認したこと\n\n- `bun run e2e`\n  - 未実施"),
    ).toEqual([]);
  });

  test("does not take the command of a child item when the parent item says it was not run", () => {
    expect(
      verifiedCommands(
        "## 確認したこと\n\n- 次は流していません\n  - `bun run e2e`",
      ),
    ).toEqual([]);
  });

  test("does not take the command of a row when another cell of the row says it was not run", () => {
    expect(
      verifiedCommands(
        "## 確認したこと\n\n| 画面 | `bun run e2e` | 動かせませんでした |",
      ),
    ).toEqual([]);
  });

  test("takes the command of the next row after a row that says it was not run", () => {
    expect(
      verifiedCommands(
        "## 確認したこと\n\n| a | `bun run e2e` | 未実施 |\n| b | `bun test a` | 通った |",
      ),
    ).toEqual(["bun test a"]);
  });

  test("takes the command of the next item after an item that says it was not run", () => {
    expect(
      verifiedCommands(
        "## 確認したこと\n\n- `bun run e2e` 未実施\n- `bun test a`",
      ),
    ).toEqual(["bun test a"]);
  });

  test("does not take the command of a paragraph when a later line of the paragraph says it was not run", () => {
    expect(
      verifiedCommands(
        "## 確認したこと\n\n`bun run e2e` を流そうとしたが、\n動かなかった。ませんでした",
      ),
    ).toEqual([]);
  });

  test("takes the command of the next paragraph after a paragraph that says it was not run", () => {
    expect(
      verifiedCommands(
        "## 確認したこと\n\n`bun run e2e` は流していません\n\n`bun test a`",
      ),
    ).toEqual(["bun test a"]);
  });

  test("takes the command of a sibling item at a deeper level, after a negation of another list", () => {
    expect(
      verifiedCommands("## 確認したこと\n\n- 流していません\n\n- `bun test a`"),
    ).toEqual(["bun test a"]);
  });

  test("does not read a line that is longer than the limit", () => {
    expect(
      verifiedCommands(
        `## 確認したこと\n\n- \`bun run e2e\` ${"あ".repeat(2_000)}\n- \`bun test a\``,
      ),
    ).toEqual(["bun test a"]);
  });

  test.each([
    ["backticks", "`".repeat(1_000_000)],
    ["spaces", ` ${" ".repeat(1_000_000)}x`],
    ["a heading of spaces", `#${" ".repeat(1_000_000)}x`],
    ["pairs of backticks", "`a ``b ```c ".repeat(80_000)],
    ["tabs and hashes", "# a \t#".repeat(150_000)],
    ["variables", "$ a=b ".repeat(150_000)],
    ["comments", "<!--".repeat(250_000)],
    ["many short lines", "`a b`\n".repeat(150_000)],
    ["many backslashes", "\\".repeat(500_000)],
    ["a table of escaped pipes", "| `a \\| b` ".repeat(80_000)],
  ])(
    "reads a body of about 1,000,000 characters in a short time (%s)",
    (_case, text) => {
      const started = Date.now();
      verifiedCommands(`## 確認したこと\n\n${text}`);

      expect(Date.now() - started).toBeLessThan(1_000);
    },
  );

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

  test.each([
    [
      "inside",
      "<details>\n<summary>確認したこと</summary>\n\n- `bun run e2e`\n\n</details>",
      ["bun run e2e"],
    ],
    [
      "after",
      "<details>\n<summary>確認したこと</summary>\n\n</details>\n\n`bun run e2e`",
      [],
    ],
    [
      "inside another part",
      "<details>\n<summary>確認したこと</summary>\n\n</details>\n<details>\n<summary>主な変更点</summary>\n\n`bun run e2e`\n\n</details>",
      [],
    ],
    [
      "under a heading inside",
      "<details>\n<summary>確認したこと</summary>\n\n### 手元\n\n`bun run e2e`\n\n</details>",
      ["bun run e2e"],
    ],
    [
      "inside, with both tags on one line, in",
      "<details open><summary>確認したこと</summary>\n\n- `bun run e2e`\n\n</details>",
      ["bun run e2e"],
    ],
    [
      "after a closing tag at the end of a line, outside",
      "<details>\n<summary>確認したこと</summary>\n\n- 手で見た</details>\n\n## 詳細\n\n`bun run e2e`",
      [],
    ],
    [
      "after a closing tag that is only code, inside",
      "<details>\n<summary>確認したこと</summary>\n\n- `</details>` を閉じた\n- `bun run e2e`\n\n</details>",
      ["bun run e2e"],
    ],
    [
      "after a closing tag with the next part on its line, outside",
      "<details>\n<summary>確認したこと</summary>\n\n</details> <details><summary>主な変更点</summary>\n\n`bun run e2e`\n\n</details>",
      [],
    ],
    [
      "on the line of the closing tag, inside",
      "<details>\n<summary>確認したこと</summary>\n\n- `bun run e2e`</details>",
      ["bun run e2e"],
    ],
  ])("reads the folded part, and a command %s it", (_name, body, commands) => {
    expect(verifiedCommands(body)).toEqual(commands);
  });
});
