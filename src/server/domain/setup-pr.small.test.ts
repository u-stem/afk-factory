import { describe, expect, test } from "bun:test";

import { limitBody, PR_BODY_LIMIT } from "@/server/domain/pr-body";
import {
  SETUP_PR_LIMITS,
  setupNoteSources,
  setupPrBody,
  setupPrNotice,
  setupPrSections,
} from "@/server/domain/setup-pr";

const CI = "#### CI\n\nCI の節";

const NOTES = {
  reviewPoints: ["e2e のテストを入れるか"],
  excluded: [{ run: "bun e2e", reason: "secrets が要る" }],
};

const ADDED = { addedClaudeMd: true, usesDocker: false };
const NOT_ADDED = { addedClaudeMd: false, usesDocker: false };

describe("setupPrNotice", () => {
  test("starts with a lead line", () => {
    expect(setupPrNotice(ADDED).split("\n")[0]).toBe(
      "この PR はエージェントが書いた初期設定です。マージの前に次の点を確認してください。",
    );
  });

  test("says that the notes are the explanation of the agent and are not verified", () => {
    expect(setupPrNotice(NOT_ADDED).split("\n")[1]).toBe(
      "- 下の「あなたがすること」と「入れなかったコマンド」はエージェントの説明で、内容は未確認です。",
    );
  });

  test("says that merging runs the commands in the confinement for every work item", () => {
    expect(setupPrNotice(NOT_ADDED).split("\n")[2]).toBe(
      "- マージするとファクトリーがこの設定のコマンドをタスクごとにこのマシンの囲いの中で実行します。",
    );
  });

  test("says that the commands run in a VM when the setup uses Docker", () => {
    expect(
      setupPrNotice({ ...NOT_ADDED, usesDocker: true }).split("\n")[2],
    ).toBe(
      "- マージするとファクトリーがこの設定のコマンドをタスクごとにこのマシンの VM の中で実行します。",
    );
  });

  test("says that CLAUDE.md becomes instructions when it was added", () => {
    expect(setupPrNotice(ADDED).split("\n")[3]).toBe(
      "- 追加した `CLAUDE.md` はこのリポジトリで作業するエージェントが従う指示になります。",
    );
  });

  test("does not mention CLAUDE.md when it was not added", () => {
    expect(setupPrNotice(NOT_ADDED)).not.toContain("CLAUDE.md");
  });

  test("keeps every bullet to one sentence", () => {
    expect(
      setupPrNotice(ADDED)
        .split("\n")
        .slice(1)
        .map((line) => line.split("。").length - 1),
    ).toEqual([1, 1, 1]);
  });
});

describe("setupPrSections", () => {
  test("starts with the notice", () => {
    expect(setupPrSections(NOTES, CI, ADDED).split("\n\n")[0]).toBe(
      setupPrNotice(ADDED),
    );
  });

  test("leaves CLAUDE.md out of the notice when it was not added", () => {
    expect(setupPrSections(NOTES, CI, NOT_ADDED).split("\n\n")[0]).toBe(
      setupPrNotice(NOT_ADDED),
    );
  });

  test("lists the points that need a decision before the left out commands", () => {
    expect(setupPrSections(NOTES, CI, ADDED).split("\n\n").slice(1)).toEqual([
      "#### あなたがすること",
      "- e2e のテストを入れるか",
      "#### 入れなかったコマンド",
      "- `bun e2e`: secrets が要る",
      "#### CI",
      "CI の節",
    ]);
  });

  test("tells that the agent did not return the form when there are no notes", () => {
    expect(
      setupPrSections(undefined, CI, ADDED).split("\n\n").slice(1, 5),
    ).toEqual([
      "#### あなたがすること",
      "- エージェントは決まった形で返しませんでした",
      "#### 入れなかったコマンド",
      "- エージェントは決まった形で返しませんでした",
    ]);
  });

  test("tells that the limit was reached, not that the form was not returned, when there are no notes", () => {
    expect(
      setupPrSections(undefined, CI, ADDED, true).split("\n\n").slice(1, 5),
    ).toEqual([
      "#### あなたがすること",
      "- PR の文を書く段が実行の上限に達したため、エージェントは書いていません",
      "#### 入れなかったコマンド",
      "- PR の文を書く段が実行の上限に達したため、エージェントは書いていません",
    ]);
  });

  test("passes the limit to the sections of the body", () => {
    expect(setupPrBody(undefined, "text", CI, ADDED, true)).toContain(
      "実行の上限に達したため",
    );
  });

  test("puts the CI section after the left out commands", () => {
    expect(setupPrSections(NOTES, CI, ADDED)).toEndWith(
      "- `bun e2e`: secrets が要る\n\n#### CI\n\nCI の節",
    );
  });

  test("keeps the code spans of the agent in a point", () => {
    const sections = setupPrSections(
      { reviewPoints: ["`bun build` を足すか"], excluded: [] },
      CI,
      ADDED,
    );

    expect(sections).toContain("- `bun build` を足すか");
  });

  test("defuses a mention, a reference and a comment in a point", () => {
    const sections = setupPrSections(
      { reviewPoints: ["@org/team <!-- #12"], excluded: [] },
      CI,
      ADDED,
    );

    expect(sections).toContain("- `@org/team` \\<\\!\\-\\- `#12`");
  });

  test("defuses a mention in a reason", () => {
    const sections = setupPrSections(
      { reviewPoints: [], excluded: [{ run: "bun e2e", reason: "@org/team" }] },
      CI,
      ADDED,
    );

    expect(sections).toContain("- `bun e2e`: `@org/team`");
  });

  test("keeps a command in one code span", () => {
    const sections = setupPrSections(
      { reviewPoints: [], excluded: [{ run: "bun e2e <b>", reason: "x" }] },
      CI,
      ADDED,
    );

    expect(sections).toContain("- `bun e2e <b>`: x");
  });

  test("does not let a heading in a point start a heading", () => {
    const sections = setupPrSections(
      { reviewPoints: ["# 見出し"], excluded: [] },
      CI,
      ADDED,
    );

    expect(sections).toContain("- \\# 見出し");
  });

  test("does not let a point with line breaks leave its bullet", () => {
    const sections = setupPrSections(
      { reviewPoints: ["一行目\n\n# 二行目"], excluded: [] },
      CI,
      ADDED,
    );

    expect(sections).toContain("- 一行目 \\# 二行目");
  });

  test("writes nothing for an empty list", () => {
    const sections = setupPrSections(
      { reviewPoints: [], excluded: [] },
      CI,
      ADDED,
    );

    expect(sections.split("\n\n").slice(1)).toEqual([
      "#### あなたがすること",
      "- なし",
      "#### 入れなかったコマンド",
      "- なし",
      "#### CI",
      "CI の節",
    ]);
  });

  test("writes 理由なし for a blank reason", () => {
    const sections = setupPrSections(
      {
        reviewPoints: [],
        excluded: [{ run: "bun e2e", reason: "  " }],
      },
      CI,
      ADDED,
    );

    expect(sections).toContain("- `bun e2e`: 理由なし");
  });

  test("drops a blank point and a blank command", () => {
    const sections = setupPrSections(
      {
        reviewPoints: [" "],
        excluded: [{ run: "", reason: "x" }],
      },
      CI,
      ADDED,
    );

    expect(sections.split("\n\n").slice(1)).toEqual([
      "#### あなたがすること",
      "- なし",
      "#### 入れなかったコマンド",
      "- なし",
      "#### CI",
      "CI の節",
    ]);
  });

  test("tells that the agent did not report in the form when it did not", () => {
    expect(
      setupPrSections(undefined, CI, ADDED).split("\n\n").slice(1),
    ).toEqual([
      "#### あなたがすること",
      "- エージェントは決まった形で返しませんでした",
      "#### 入れなかったコマンド",
      "- エージェントは決まった形で返しませんでした",
      "#### CI",
      "CI の節",
    ]);
  });
});

describe("setupNoteSources", () => {
  test("gives the points and the reasons before the marks are arranged", () => {
    expect(
      setupNoteSources({
        reviewPoints: ['a="b c"'],
        excluded: [{ run: "bun e2e", reason: "f(x y)" }],
      }),
    ).toEqual(['a="b c"', "f(x y)"]);
  });

  test("gives nothing when the agent did not answer in the form", () => {
    expect(setupNoteSources(undefined)).toEqual([]);
  });
});

describe("setupPrBody", () => {
  test("puts the sections of the factory before the body of the agent", () => {
    const body = setupPrBody(NOTES, "エージェントの本文", CI, ADDED);

    expect(body.split("\n\n").slice(0, 1)).toEqual([setupPrNotice(ADDED)]);
  });

  test("separates the body of the agent with a rule", () => {
    expect(setupPrBody(NOTES, "エージェントの本文", CI, ADDED)).toEndWith(
      "#### CI\n\nCI の節\n\n---\n\nエージェントの本文",
    );
  });

  test("keeps the heading that the agent wrote after the sections of the factory", () => {
    const body = setupPrBody(
      NOTES,
      "#### あなたがすること\n\n- 何もありません",
      CI,
      ADDED,
    );

    expect(body.indexOf("- e2e のテストを入れるか")).toBeLessThan(
      body.lastIndexOf("#### あなたがすること"),
    );
  });
});

describe("the size of the pull request body", () => {
  // GitHub の本文の上限。
  const GITHUB_LIMIT = 65_536;
  // ファクトリーの記録の折りたたみに残す長さ。
  const RECORD_ROOM = 12_000;

  // 1字が、コードの範囲に入れると3倍になる(バッククォートの並び)か、バックスラッシュで2倍になる(記号)文を、上限まで並べる。
  test.each([
    ["backticks", "`"],
    ["punctuation", "!"],
    ["code words", "a_"],
    ["Japanese", "あ"],
  ])(
    "stays within GitHub's limit with the longest notes of %s",
    (_case, unit) => {
      const fill = (length: number) =>
        unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
      const notes = {
        reviewPoints: Array.from({ length: SETUP_PR_LIMITS.reviewPoints }, () =>
          fill(SETUP_PR_LIMITS.point),
        ),
        excluded: Array.from({ length: SETUP_PR_LIMITS.excluded }, () => ({
          run: fill(SETUP_PR_LIMITS.run),
          reason: fill(SETUP_PR_LIMITS.reason),
        })),
      };

      const body = setupPrBody(
        notes,
        limitBody("b".repeat(PR_BODY_LIMIT * 2)),
        CI,
        ADDED,
      );

      expect(body.length).toBeLessThan(GITHUB_LIMIT - RECORD_ROOM);
    },
  );
});

describe("a reference to an image of the item in setupPrSections", () => {
  const ADDRESS =
    "https://github.com/user-attachments/assets/01234567-89ab-4cde-8f01-23456789abcd";

  test("does not break the code span of a command", () => {
    const text = setupPrSections(
      {
        reviewPoints: [],
        excluded: [{ run: `${ADDRESS}\`x @org/team`, reason: "x" }],
      },
      "",
      NOT_ADDED,
    );

    expect(text).toContain("- `` `x @org/team ``: x");
  });

  test("leaves a fixed text when the command was only a reference", () => {
    const text = setupPrSections(
      { reviewPoints: [], excluded: [{ run: ADDRESS, reason: "x" }] },
      "",
      NOT_ADDED,
    );

    expect(text).toContain("- 表示できないコマンド: x");
  });

  test("does not break the code span of a point to look at", () => {
    const text = setupPrSections(
      { reviewPoints: [`${ADDRESS}\`x @org/team`], excluded: [] },
      "",
      NOT_ADDED,
    );

    expect(text).not.toContain("user-attachments");
    expect(text).toContain("`@org/team`");
  });
});
