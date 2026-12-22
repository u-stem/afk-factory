import { describe, expect, test } from "bun:test";

import {
  closesIssue,
  listsAgentOmission,
  omissionsSection,
  type PrOmission,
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

describe("omissionsSection", () => {
  test("says none when nothing was left out", () => {
    expect(omissionsSection([])).toBe(
      "## 頼まれた範囲で入れなかったこと\n\nなし",
    );
  });

  test("lists each part with its reason and who left it out", () => {
    expect(omissionsSection([BY_HUMAN, BY_AGENT])).toBe(
      [
        "## 頼まれた範囲で入れなかったこと",
        "",
        "- 整理の時間の上書き",
        "  - 理由: まだ設定がない",
        "  - 人が承認した要件で外した",
        "- 直しの回数の上書き",
        "  - 理由: 定数を設定に移す変更が大きい",
        "  - エージェントの判断で入れなかった",
      ].join("\n"),
    );
  });

  test("says that it could not be read when the answer had no list", () => {
    expect(omissionsSection(undefined)).toBe(
      "## 頼まれた範囲で入れなかったこと\n\nエージェントの答えから読めなかったため、確かめられていません。",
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

  test.each([
    ["the section that the factory wrote", AGENT_SECTION, true],
    ["CRLF line breaks", AGENT_SECTION.replaceAll("\n", "\r\n"), true],
    ["a section before another one", `${AGENT_SECTION}\n\n## 詳細`, true],
    ["parts that a person left out", omissionsSection([BY_HUMAN]), false],
    ["nothing left out", omissionsSection([]), false],
    ["an unread list", omissionsSection(undefined), false],
    ["no section", "- エージェントの判断で入れなかった", false],
    [
      "the line in another section",
      `${omissionsSection([])}\n\n## 詳細\n\n- エージェントの判断で入れなかった`,
      false,
    ],
  ])("reads %s", (_, prose, expected) => {
    expect(listsAgentOmission(prose)).toBe(expected);
  });
});
