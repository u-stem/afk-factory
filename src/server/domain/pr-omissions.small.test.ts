import { describe, expect, test } from "bun:test";

import {
  closesIssue,
  type ListedOmission,
  listsAgentOmission,
  omissionSources,
  type OmissionsReading,
  omissionsSection,
  type PrOmission,
  readOmissions,
  saysOmissionsUnread,
  withCurrentOmissionWords,
} from "@/server/domain/pr-omissions";

const BY_HUMAN: PrOmission = {
  part: "整理の時間の上書き",
  reason: "まだ設定がない",
  decidedBy: "human",
};

const BY_AGENT: PrOmission = {
  part: "直しの回数の上書き",
  reason: "定数を設定に移す変更が大きい",
  decidedBy: "agent",
};

const UNREAD =
  "エージェントの回答から読み取れなかったため、確認できていません。";

const section = (...lines: readonly string[]) =>
  ["## 依頼の範囲で対応しなかったこと", "", ...lines].join("\n");

// 修正の実行が、入れなかった部分がなくなった後も、折りたたみを残した節。
const FOLDED_NONE = section(
  "<details>",
  "<summary>0件（エージェントの判断: 0件）</summary>",
  "",
  "なし",
  "",
  "</details>",
);

describe("omissionsSection", () => {
  test("says none when nothing was left out", () => {
    expect(omissionsSection([])).toBe(
      "## 依頼の範囲で対応しなかったこと\n\nなし",
    );
  });

  test("folds the parts, each with its reason and who left it out, under their count", () => {
    expect(omissionsSection([BY_HUMAN, BY_AGENT])).toBe(
      [
        "## 依頼の範囲で対応しなかったこと",
        "",
        "<details>",
        "<summary>2件（エージェントの判断: 1件）</summary>",
        "",
        "- 整理の時間の上書き",
        "  - 理由: まだ設定がない",
        "  - 承認した要件で外した",
        "- 直しの回数の上書き",
        "  - 理由: 定数を設定に移す変更が大きい",
        "  - エージェントの判断で対応しなかった",
        "",
        "</details>",
      ].join("\n"),
    );
  });

  test("says that it could not be read when the answer had no list", () => {
    expect(omissionsSection(undefined)).toBe(
      "## 依頼の範囲で対応しなかったこと\n\nエージェントの回答から読み取れなかったため、確認できていません。",
    );
  });

  test("keeps the text of the agent on one line of plain text", () => {
    expect(
      omissionsSection([
        { part: "a\n## b", reason: "see @someone", decidedBy: "agent" },
      ]),
    ).toContain("- a \\#\\# b\n  - 理由: see `@someone`\n");
  });

  test("fills in an empty part and reason", () => {
    expect(
      omissionsSection([{ part: " ", reason: "", decidedBy: "agent" }]),
    ).toContain("- 部分の説明なし\n  - 理由: 理由なし\n");
  });
});

describe("omissionSources", () => {
  test("gives the parts and the reasons before the marks are arranged", () => {
    expect(
      omissionSources([
        { part: 'a="b c"', reason: "f(x\ny)", decidedBy: "agent" },
      ]),
    ).toEqual(['a="b c"', "f(x y)"]);
  });

  test("gives nothing when the parts were not read", () => {
    expect(omissionSources(undefined)).toEqual([]);
  });
});

describe("closesIssue", () => {
  test("closes when nothing was left out", () => {
    expect(closesIssue([])).toBe(true);
  });

  test("closes when only the approved requirements left parts out", () => {
    expect(closesIssue([BY_HUMAN, BY_HUMAN])).toBe(true);
  });

  test("does not close when the agent left a part out", () => {
    expect(closesIssue([BY_HUMAN, BY_AGENT])).toBe(false);
  });

  test("does not close when the list could not be read", () => {
    expect(closesIssue(undefined)).toBe(false);
  });
});

describe("listsAgentOmission", () => {
  const AGENT_SECTION = omissionsSection([BY_AGENT]);
  const FOLDED =
    "<details>\n<summary>詳細</summary>\n\n- 確かめたこと\n\n</details>";

  test.each([
    ["the section that the factory wrote", AGENT_SECTION, true],
    ["CRLF line breaks", AGENT_SECTION.replaceAll("\n", "\r\n"), true],
    ["a section before another one", `${AGENT_SECTION}\n\n## 詳細`, true],
    ["parts that a person left out", omissionsSection([BY_HUMAN]), false],
    ["nothing left out", omissionsSection([]), false],
    ["an unread list", omissionsSection(undefined), false],
    ["no section", "- エージェントの判断で対応しなかった", false],
    ["none as a list item", section("- なし。"), false],
    ["none before a rule", section("なし", "", "---"), false],
    ["text that is not a list", section("並べ替えは入れていない。"), true],
    ["an unread list with a part", section(UNREAD, "", "- 並べ替え"), true],
    [
      "a part under an introduction",
      section("次のとおりです。", "", "- 並べ替え", "  - 人の修正依頼で変えた"),
      false,
    ],
    ["a part without who left it out", section("- 並べ替え"), true],
    [
      "a part whose first line is the text of a person",
      section("- 承認した要件で外した", "  - 理由: 大きい"),
      true,
    ],
    [
      "a part whose label is changed",
      section("- 並べ替え", "  - 承認した要件で外したものではない"),
      true,
    ],
    [
      "a part with both labels",
      section(
        "- 並べ替え",
        "  - 人の修正依頼で変えた",
        "  - エージェントの判断で対応しなかった",
      ),
      true,
    ],
    [
      "one unclear part among those that a person left out",
      section("- 並べ替え", "  - 人の修正依頼で変えた", "- 検索", "  - 不明"),
      true,
    ],
    [
      "the line in another section",
      `${omissionsSection([])}\n\n## 詳細\n\n- エージェントの判断で対応しなかった`,
      false,
    ],
    ["none before folded text", `${omissionsSection([])}\n\n${FOLDED}`, false],
    [
      "parts that a person left out before folded text",
      `${omissionsSection([BY_HUMAN])}\n\n${FOLDED}`,
      false,
    ],
    [
      "parts that a person left out before indented folded text",
      `${omissionsSection([BY_HUMAN])}\n\n  ${FOLDED}`,
      false,
    ],
    [
      "a part that the agent left out before folded text",
      `${AGENT_SECTION}\n\n${FOLDED}`,
      true,
    ],
    [
      "a list that is folded itself",
      section("<details>", "", "- 並べ替え", "", "</details>"),
      true,
    ],
    ["none that is folded under a count of zero", FOLDED_NONE, false],
    ["folded text that is empty", section("<details>", "</details>"), true],
    [
      "a count of zero with a part beside it",
      FOLDED_NONE.replace("件）", "件）。並べ替えは別"),
      true,
    ],
    [
      "a count without the parts",
      FOLDED_NONE.replace("0件", "3件").replace("なし", ""),
      true,
    ],
  ])("reads %s", (_, prose, expected) => {
    expect(listsAgentOmission(prose)).toBe(expected);
  });

  test.each([
    ["a full stop", "  - ", "。"],
    ["a prefix", "  - 誰が外したか: ", ""],
    ["a full-width colon", "  - 誰が外したか\uFF1A", "。"],
    ["another list marker", "  * ", ""],
    ["bold text", "  - **", "**"],
    ["quotes", "  - 誰が外したか: 「", "」"],
  ])("reads who left a part out with %s", (_, before, after) => {
    const listed = (label: string) =>
      listsAgentOmission(
        section("* 並べ替え", "  * 理由: 大きい", `${before}${label}${after}`),
      );

    expect(listed("エージェントの判断で対応しなかった")).toBe(true);
    expect(listed("承認した要件で外した")).toBe(false);
    expect(listed("人の修正依頼で変えた")).toBe(false);
  });
});

describe("saysOmissionsUnread", () => {
  test.each([
    ["an unread list", omissionsSection(undefined), true],
    ["an unread list with a part", section(UNREAD, "", "- 並べ替え"), true],
    ["nothing left out", omissionsSection([]), false],
    ["the text outside the section", UNREAD, false],
  ])("reads %s", (_, prose, expected) => {
    expect(saysOmissionsUnread(prose)).toBe(expected);
  });
});

// 文言を変える前に作った PR の本文の節。
const FORMER_HEADING = "## 頼まれた範囲で入れなかったこと";
const FORMER_BY_AGENT = [
  FORMER_HEADING,
  "",
  "- 並べ替え",
  "  - 理由: 大きい",
  "  - エージェントの判断で入れなかった",
].join("\n");
const FORMER_UNREAD = `${FORMER_HEADING}\n\nエージェントの答えから読めなかったため、確かめられていません。`;

describe("a section written in the former words", () => {
  test("still tells that the agent left a part out", () => {
    expect(listsAgentOmission(FORMER_BY_AGENT)).toBe(true);
  });

  test("still tells that the list could not be read", () => {
    expect(saysOmissionsUnread(FORMER_UNREAD)).toBe(true);
  });

  test("is read back with who left the part out", () => {
    expect(readOmissions(FORMER_BY_AGENT)).toEqual({
      kind: "listed",
      parts: [{ part: "並べ替え", reason: "大きい", decidedBy: "agent" }],
    });
  });

  test("becomes the heading and the words that are written now", () => {
    expect(withCurrentOmissionWords(FORMER_BY_AGENT)).toBe(
      section(
        "- 並べ替え",
        "  - 理由: 大きい",
        "  - エージェントの判断で対応しなかった",
      ),
    );
  });

  test("is read back with what the approved requirements left out", () => {
    expect(
      readOmissions(
        section(
          "- 並べ替え",
          "  - 理由: 大きい",
          "  - 人が承認した要件で外した",
        ),
      ),
    ).toEqual({
      kind: "listed",
      parts: [{ part: "並べ替え", reason: "大きい", decidedBy: "human" }],
    });
  });

  test("becomes the words for the approved requirements that are written now", () => {
    expect(
      withCurrentOmissionWords("- 並べ替え\n  - 人が承認した要件で外した"),
    ).toBe("- 並べ替え\n  - 承認した要件で外した");
  });

  test("becomes the sentence for an unread list that is written now", () => {
    expect(withCurrentOmissionWords(FORMER_UNREAD)).toBe(
      omissionsSection(undefined),
    );
  });
});

describe("readOmissions", () => {
  const listed = (...parts: readonly ListedOmission[]): OmissionsReading => ({
    kind: "listed",
    parts,
  });

  test("reads the parts that the factory wrote", () => {
    expect(
      readOmissions(
        `本文\n\n${omissionsSection([
          BY_HUMAN,
          { part: "Undo (all).", reason: "Too big.", decidedBy: "agent" },
        ])}\n\n## 詳細\n\n- 別の節`,
      ),
    ).toEqual(
      listed(BY_HUMAN, {
        part: "Undo (all).",
        reason: "Too big.",
        decidedBy: "agent",
      }),
    );
  });

  test.each([
    ["the word of the factory", omissionsSection([])],
    ["a list item with a full stop", section("- なし。")],
    ["CRLF line breaks", section("なし").replaceAll("\n", "\r\n")],
    ["folded text", section("<details>", "", "なし", "", "</details>")],
    [
      "folded text whose tag has an attribute",
      section("<details open>", "", "なし", "", "</details>"),
    ],
    ["folded text under a count of zero", FOLDED_NONE],
  ])("tells that nothing was left out (%s)", (_case, prose) => {
    expect(readOmissions(prose)).toEqual(listed());
  });

  test.each([
    ["no copy of the text", undefined],
    ["no section", "- エージェントの判断で対応しなかった"],
    ["a section without text", section("")],
    ["folded text that is empty", section("<details>", "</details>")],
    ["an unread list", omissionsSection(undefined)],
    ["an unread list with a part", section(UNREAD, "", "- 並べ替え")],
    ["text that is not a list", section("並べ替えは入れていない。")],
    ["none with other text", section("なし", "ただし、並べ替えは別。")],
    [
      "a count without the parts",
      FOLDED_NONE.replace("0件", "3件").replace("なし", ""),
    ],
    [
      "a part named none with a reason",
      omissionsSection([
        { part: "なし", reason: "すべて入れた", decidedBy: "agent" },
      ]),
    ],
    [
      "a part named none with a reason beside another part",
      omissionsSection([
        BY_HUMAN,
        { part: "なし。", reason: "ほかは入れた", decidedBy: "agent" },
      ]),
    ],
  ])("does not tell that nothing was left out (%s)", (_case, prose) => {
    expect(readOmissions(prose)).toEqual({ kind: "unknown" });
  });

  test.each([
    ["the approved requirements", "承認した要件で外した。", "human"],
    ["a change request", "誰が外したか: 修正依頼で変えた", "human_request"],
    [
      "a change request, in the former words",
      "誰が外したか: 人の修正依頼で変えた",
      "human_request",
    ],
    ["the agent", "**エージェントの判断で対応しなかった**", "agent"],
  ] as const)("reads who left a part out (%s)", (_case, line, decidedBy) => {
    expect(
      readOmissions(
        section("前置き", "* 並べ替え", "  * 理由\uFF1A 大きい", `  * ${line}`),
      ),
    ).toEqual(listed({ part: "並べ替え", reason: "大きい", decidedBy }));
  });

  test("leaves out an item that only says none beside a part", () => {
    expect(readOmissions(section("- なし", "- 並べ替え"))).toEqual(
      listed({ part: "並べ替え", reason: null, decidedBy: "unreadable" }),
    );
  });

  test("keeps the agent as the one who left a part out when both are written", () => {
    expect(
      readOmissions(
        section(
          "- 並べ替え",
          "  - 人の修正依頼で変えた",
          "  - エージェントの判断で対応しなかった",
        ),
      ),
    ).toEqual(listed({ part: "並べ替え", reason: null, decidedBy: "agent" }));
  });

  test("keeps the lines that it cannot read, and does not guess who left the part out", () => {
    expect(
      readOmissions(section("- 並べ替え", "  - 理由: 大きい", "  - 相談の上")),
    ).toEqual(
      listed({
        part: "並べ替え",
        reason: "大きい 相談の上",
        decidedBy: "unreadable",
      }),
    );
  });

  test("leaves the tags of a folded list out of the reason", () => {
    expect(
      readOmissions(section("<details>", "", "- 並べ替え", "", "</details>")),
    ).toEqual(
      listed({ part: "並べ替え", reason: null, decidedBy: "unreadable" }),
    );
  });

  test("does not read who left a part out from its first line", () => {
    expect(
      readOmissions(section("- 承認した要件で外した", "  - 理由: 大きい")),
    ).toEqual(
      listed({
        part: "承認した要件で外した",
        reason: "大きい",
        decidedBy: "unreadable",
      }),
    );
  });

  test("keeps the label of the reason in the middle of a line", () => {
    expect(
      readOmissions(section("- 並べ替え", "  - 見送った理由: 大きい")),
    ).toEqual(
      listed({
        part: "並べ替え",
        reason: "見送った理由: 大きい",
        decidedBy: "unreadable",
      }),
    );
  });
});
