import { describe, expect, test } from "bun:test";

import { verifiedCommands } from "@/server/domain/body-commands";
import { FACTORY_PR_TEMPLATE } from "@/server/infrastructure/agent/extension-files";

describe("the bundled pull request template", () => {
  // 頼む文と、本文の主張の確認が、この欄を名前で指す。
  test.each(["## 見てほしい点", "## 確認したこと"])(
    "has the section %s that the prompts and the checks name",
    (heading) => {
      expect(FACTORY_PR_TEMPLATE.split("\n")).toContain(heading);
    },
  );

  test("asks for what else the change affects right after what it changes", () => {
    const headings = FACTORY_PR_TEMPLATE.split("\n").filter((line) =>
      line.startsWith("## "),
    );

    expect(headings.slice(0, 2)).toEqual(["## 何を変えたか", "## 影響の範囲"]);
  });

  test("asks to say so when the change affects nothing else", () => {
    const [, scope = ""] = FACTORY_PR_TEMPLATE.split("## 影響の範囲");

    expect(scope.split("\n## ")[0]).toContain("なければ「なし」と書く");
  });

  test("tells the reader not to merge before the points are answered", () => {
    const [, points = ""] = FACTORY_PR_TEMPLATE.split("## 見てほしい点");

    expect(points.split("\n## ")[0]).toContain(
      "> 答えが出るまで、マージしないでください。",
    );
  });

  test("asks for at most three points, each with what happens without an answer", () => {
    const [, points = ""] = FACTORY_PR_TEMPLATE.split("## 見てほしい点");

    expect(points.split("\n## ")[0]).toMatch(
      /3つまで[^]*「答えがなければ: こう扱う」/,
    );
  });

  test("asks for a reason for each screen that was not looked at", () => {
    const [, screens = ""] = FACTORY_PR_TEMPLATE.split("## 画面の変更");

    expect(screens.split("\n## ")[0]).toContain(
      "見ていない画面には、1つずつ理由を添える",
    );
  });

  test("does not hold a command that would be read as something that was run", () => {
    expect(verifiedCommands(FACTORY_PR_TEMPLATE)).toEqual([]);
  });
});
