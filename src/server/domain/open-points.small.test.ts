import { describe, expect, test } from "bun:test";

import { openPointCount } from "@/server/domain/open-points";
import { setupPrBody } from "@/server/domain/setup-pr";

const section = (...lines: readonly string[]) =>
  [
    "## 何が変わるか",
    "",
    "- 並べ替えを足した",
    "",
    "## あなたがすること",
    "",
    ...lines,
    "",
    "**マージの後にすること:** 次の2つ",
    "",
    "- 環境変数を足す",
    "- 本番で確かめる",
    "",
    "## 知っておくこと",
    "",
    "- **戻し方:** revert で戻る",
  ].join("\n");

describe("openPointCount", () => {
  test("goes on after a line that only speaks of what comes after the merge", () => {
    expect(
      openPointCount(
        section(
          "- a か",
          "  - マージの後にすることが増える",
          "- マージの後にすることを自動にするか",
          "- b か",
        ),
      ),
    ).toBe(3);
  });

  test("counts the points in the box of the template, without what is under them", () => {
    expect(
      openPointCount(
        section(
          "> [!IMPORTANT]",
          "> 答えが出るまで、マージしないでください。",
          ">",
          "> 1. **古い順のままにするか**",
          ">    - 勧め: する",
          "> 2. **上限を50件にするか**",
          ">    - 勧め: する",
        ),
      ),
    ).toBe(2);
  });

  test.each([
    ["a plain list", ["- a か", "- b か", "- c か"], 3],
    ["a text without a list", ["この名前でよいか、決めてください。"], 1],
    ["nothing", ["なし"], 0],
    ["nothing in a list", ["- なし"], 0],
    [
      "the box left as it is",
      [
        "> [!IMPORTANT]",
        "> 答えが出るまで、マージしないでください。",
        ">",
        "> 1. **〜か**",
        ">    -",
        ">    - 勧め:",
      ],
      0,
    ],
    [
      "a point whose answer to choose is not indented",
      ["1. a か", "- 勧め: 出す"],
      1,
    ],
    [
      "a point of the version before, whose default is not indented",
      ["1. a か", "- 答えがなければ: 出す"],
      1,
    ],
    ["nothing with a reason", ["なし（すべて確かめた）"], 0],
    ["nothing in other words", ["決めることはありません。"], 0],
    [
      "nothing in the words of the template",
      ["マージの前に決めることは、ありません。"],
      0,
    ],
    ["nothing with a line under it", ["なし", "", "---", "<br>"], 0],
    ["a line of marks with spaces", ["- a か", "", "- - -"], 1],
    [
      "a point that starts with the word for nothing",
      ["- なし（null）を既定にしてよいか（答えがなければ: する）"],
      1,
    ],
    ["a comment", ["<!--", "- 3つまで書く", "-->", "なし"], 0],
    ["a list inside a code block", ["```", "- a", "```", "- b か"], 1],
    ["a smaller heading inside", ["### 名前", "- a か"], 1],
  ])("counts %s", (_case, lines, count) => {
    expect(openPointCount(section(...lines))).toBe(count);
  });

  test.each([
    ["an open comment mark in code", "`<!--` を消した"],
    ["code of one line in three marks", "```bun test``` を通した"],
    ["an open comment mark in a code block", "```html\n<!-- 閉じない\n```"],
  ])("reads on after %s", (_case, line) => {
    expect(openPointCount(`${line}\n\n## あなたがすること\n\n- a か`)).toBe(1);
  });

  // 最後の2つは、前の版の見出しである。
  test.each([
    "あなたがすること（2つ）",
    "⚠️ あなたがすること",
    "見てほしい点",
    "見てほしい点（2つ）",
  ])("reads the heading %s", (heading) => {
    expect(openPointCount(`## ${heading}\n\n- a か`)).toBe(1);
  });

  test("does not read another heading that only starts alike", () => {
    expect(openPointCount("## あなたがすることへの答え\n\n- a")).toBe(0);
  });

  test("counts the points of a setup pull request", () => {
    const body = setupPrBody(
      { reviewPoints: ["e2e を入れるか", "型検査を入れるか"], excluded: [] },
      "本文",
      "#### CI",
      { addedClaudeMd: false, usesDocker: false },
    );

    expect(openPointCount(body)).toBe(2);
  });

  test.each([false, true])(
    "counts nothing when the agent gave no points for a setup (limit reached: %s)",
    (limitReached) => {
      const body = setupPrBody(
        undefined,
        "本文",
        "#### CI",
        { addedClaudeMd: false, usesDocker: false },
        limitReached,
      );

      expect(openPointCount(body)).toBe(0);
    },
  );

  test("counts nothing in a body without the section", () => {
    expect(openPointCount("## 確認したこと\n\n- 動かした")).toBe(0);
  });

  test("counts up to the end when no heading follows", () => {
    expect(openPointCount("## あなたがすること\n\n- a か")).toBe(1);
  });

  test.each([
    ["under a heading of its own", "### マージの後にすること\n\n- b"],
    ["as a list item", "- **マージの後にすること:** なし"],
  ])("does not count what comes after the merge %s", (_name, after) => {
    expect(openPointCount(`## あなたがすること\n\n- a か\n\n${after}`)).toBe(1);
  });
});
