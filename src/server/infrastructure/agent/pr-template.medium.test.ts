import { describe, expect, test } from "bun:test";

import { verifiedCommands } from "@/server/domain/body-commands";
import { openPointCount } from "@/server/domain/open-points";
import { PR_SECTIONS } from "@/server/domain/pr-sections";
import { FACTORY_PR_TEMPLATE } from "@/server/infrastructure/agent/extension-files";

// 節の中身。見出しの次から、次の節の前まで。
const sectionOf = (heading: string) =>
  FACTORY_PR_TEMPLATE.split(`\n## ${heading}\n`)[1]?.split("\n## ")[0] ?? "";

const headings = FACTORY_PR_TEMPLATE.split("\n").filter((line) =>
  line.startsWith("## "),
);

describe("the bundled pull request template", () => {
  // 頼む文、点の数、本文の主張の確認が、この欄を名前で指す。
  test.each([
    `## ${PR_SECTIONS.yourTurn}`,
    `**${PR_SECTIONS.afterMerge}:**`,
    `- **${PR_SECTIONS.effects}:**`,
    `- **${PR_SECTIONS.unchecked}:**`,
    `<summary>${PR_SECTIONS.checked}</summary>`,
  ])("has the part %s that the prompts and the checks name", (part) => {
    const lines = FACTORY_PR_TEMPLATE.split("\n");

    expect(lines.filter((line) => line.startsWith(part))).toHaveLength(1);
  });

  test("puts what the person needs for the merge before the details", () => {
    expect(headings).toEqual([
      "## 何が変わるか",
      "## あなたがすること",
      "## 知っておくこと",
      "## 画面の変更",
      "## 詳細",
    ]);
  });

  test("folds everything in the details", () => {
    const shown = sectionOf("詳細")
      .replaceAll(/<details>[^]*?<\/details>|<!--[^]*?-->/g, "")
      .trim();

    expect(shown).toBe("");
  });

  test("tells the reader not to merge before the points are answered", () => {
    expect(sectionOf(PR_SECTIONS.yourTurn)).toContain(
      "> 答えが出るまで、マージしないでください。",
    );
  });

  test("asks for at most three points, each with an answer to choose", () => {
    expect(sectionOf(PR_SECTIONS.yourTurn)).toMatch(
      /3つまで[^]*「勧め: 」[^]*問いへの答えを1つ選び/,
    );
  });

  test("asks for how to undo the change, with what a revert leaves", () => {
    expect(sectionOf("知っておくこと")).toMatch(
      /\*\*戻し方:\*\*.*revert で戻らないもの/,
    );
  });

  // 本文の主張の確認が読むのは、「確認したこと」だけである。
  test("keeps the commands out of the part before the details", () => {
    expect(sectionOf("知っておくこと")).toMatch(
      /\*\*確認済み:\*\*.*コマンドは「確認したこと」に書く/,
    );
  });

  test("asks for a reason for each screen that was not looked at", () => {
    expect(sectionOf("詳細")).toContain(
      "見ていない画面には、1つずつ理由を添える",
    );
  });

  test("does not hold a command that would be read as something that was run", () => {
    expect(verifiedCommands(FACTORY_PR_TEMPLATE)).toEqual([]);
  });

  test("counts only what the person decides before the merge", () => {
    const filled = FACTORY_PR_TEMPLATE.replace(
      "1. **〜か**",
      "1. **古い順にするか**",
    ).replace(
      `**${PR_SECTIONS.afterMerge}:**`,
      `**${PR_SECTIONS.afterMerge}:**\n\n- 環境変数を足す\n`,
    );

    expect([
      openPointCount(FACTORY_PR_TEMPLATE),
      openPointCount(filled),
    ]).toEqual([0, 1]);
  });
});
