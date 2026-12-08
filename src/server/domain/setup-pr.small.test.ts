import { describe, expect, test } from "bun:test";

import {
  SETUP_PR_NOTICE,
  setupPrBody,
  setupPrSections,
} from "@/server/domain/setup-pr";

const NOTES = {
  reviewPoints: ["e2e のテストを入れるか"],
  excluded: [{ run: "bun e2e", reason: "secrets が要る" }],
};

describe("setupPrSections", () => {
  test("starts with the fixed sentence", () => {
    expect(setupPrSections(NOTES).split("\n\n")[0]).toBe(SETUP_PR_NOTICE);
  });

  test("says that the reasons are not verified and that merging runs the commands", () => {
    expect(SETUP_PR_NOTICE).toStartWith(
      "入れなかった理由と判断が要る点は、エージェントの説明で、ファクトリーは確かめておらず、マージすると、ファクトリーがこの設定のコマンドを、作業項目ごとにこのマシンで流します。",
    );
  });

  test("says that CLAUDE.md becomes instructions that later agents follow", () => {
    expect(SETUP_PR_NOTICE).toEndWith(
      "足した `CLAUDE.md` は、これから作業するエージェントが従う指示になります。",
    );
  });

  test("lists the points that need a decision before the left out commands", () => {
    expect(setupPrSections(NOTES).split("\n\n").slice(1)).toEqual([
      "#### 判断が要る点",
      "- `e2e のテストを入れるか`",
      "#### 入れなかったコマンド",
      "- `bun e2e`: `secrets が要る`",
    ]);
  });

  test("puts the sentences of the agent in code spans", () => {
    const sections = setupPrSections({
      reviewPoints: ["@org/team <!-- #12"],
      excluded: [{ run: "bun e2e", reason: "@org/team" }],
    });

    expect(sections).toContain("- `@org/team <!-- #12`");
  });

  test("writes nothing for an empty list", () => {
    const sections = setupPrSections({ reviewPoints: [], excluded: [] });

    expect(sections.split("\n\n").slice(1)).toEqual([
      "#### 判断が要る点",
      "- なし",
      "#### 入れなかったコマンド",
      "- なし",
    ]);
  });

  test("writes 理由なし for a blank reason", () => {
    const sections = setupPrSections({
      reviewPoints: [],
      excluded: [{ run: "bun e2e", reason: "  " }],
    });

    expect(sections).toContain("- `bun e2e`: 理由なし");
  });

  test("drops a blank point and a blank command", () => {
    const sections = setupPrSections({
      reviewPoints: [" "],
      excluded: [{ run: "", reason: "x" }],
    });

    expect(sections.split("\n\n").slice(1)).toEqual([
      "#### 判断が要る点",
      "- なし",
      "#### 入れなかったコマンド",
      "- なし",
    ]);
  });

  test("tells that the agent did not report in the form when it did not", () => {
    expect(setupPrSections(undefined).split("\n\n").slice(1)).toEqual([
      "#### 判断が要る点",
      "- エージェントは、決まった形で返しませんでした",
      "#### 入れなかったコマンド",
      "- エージェントは、決まった形で返しませんでした",
    ]);
  });
});

describe("setupPrBody", () => {
  test("puts the sections of the factory before the body of the agent", () => {
    const body = setupPrBody(NOTES, "エージェントの本文");

    expect(body.split("\n\n").slice(0, 1)).toEqual([SETUP_PR_NOTICE]);
  });

  test("separates the body of the agent with a rule", () => {
    expect(setupPrBody(NOTES, "エージェントの本文")).toEndWith(
      "- `bun e2e`: `secrets が要る`\n\n---\n\nエージェントの本文",
    );
  });

  test("keeps the heading that the agent wrote after the sections of the factory", () => {
    const body = setupPrBody(NOTES, "#### 判断が要る点\n\n- 何もありません");

    expect(body.indexOf("`e2e のテストを入れるか`")).toBeLessThan(
      body.lastIndexOf("#### 判断が要る点"),
    );
  });
});
