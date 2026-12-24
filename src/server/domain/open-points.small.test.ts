import { describe, expect, test } from "bun:test";

import { openPointCount } from "@/server/domain/open-points";

const section = (...lines: readonly string[]) =>
  [
    "## 何を変えたか",
    "",
    "- 並べ替えを足した",
    "",
    "## 見てほしい点",
    "",
    ...lines,
    "",
    "## 確認したこと",
    "",
    "- 動かした",
  ].join("\n");

describe("openPointCount", () => {
  test("counts the points in the box of the template, without what is under them", () => {
    expect(
      openPointCount(
        section(
          "> [!IMPORTANT]",
          "> 答えが出るまで、マージしないでください。",
          ">",
          "> 1. 古い順のままでよいか",
          ">    - 答えがなければ: 古い順のままにする",
          "> 2. 上限を50件にしてよいか",
          ">    - 答えがなければ: 50件にする",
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
        "> 1.",
      ],
      0,
    ],
    ["a comment", ["<!--", "- 3つまで書く", "-->", "なし"], 0],
    ["a list inside a code block", ["```", "- a", "```", "- b か"], 1],
    ["a smaller heading inside", ["### 名前", "- a か"], 1],
  ])("counts %s", (_case, lines, count) => {
    expect(openPointCount(section(...lines))).toBe(count);
  });

  test("counts nothing in a body without the section", () => {
    expect(openPointCount("## 確認したこと\n\n- 動かした")).toBe(0);
  });

  test("counts up to the end when no heading follows", () => {
    expect(openPointCount("## 見てほしい点\n\n- a か")).toBe(1);
  });
});
