import { describe, expect, test } from "bun:test";

import {
  attributionInstructions,
  AUDIT_FIX_TARGETS,
  AUDIT_NEW_PROPOSALS_MAX,
  AUDIT_PREVENTABLE_STAGES,
  AUDIT_PROPOSAL_LINE_LABEL,
  AUDIT_PROPOSAL_NEW_WORD,
  AUDIT_PROPOSAL_NONE_WORD,
  AUDIT_PROPOSAL_TITLE_MAX,
  AUDIT_SEVERITIES,
  AUDIT_STAGE_LINE_LABEL,
  AUDIT_TARGET_LINE_LABEL,
  type AuditFindingAspect,
  auditFindingAspectOf,
  auditFindingProse,
  auditFindingStageOf,
  type AuditPreventableStage,
  headingInstructions,
  isAuditDefectSeverity,
  isAuditFixTarget,
  isAuditPreventableStage,
  isAuditSeverity,
  normalizeProposalTitle,
  proposalTitleKey,
  readAuditDefects,
  readAuditFindings,
} from "@/server/domain/audit-attribution";
import { REVIEW_ASPECTS } from "@/server/domain/review-aspect";

describe("the words of the attribution", () => {
  test("names the stages that could have prevented a problem", () => {
    expect(AUDIT_PREVENTABLE_STAGES).toEqual([
      "登録の前の確かめ",
      "設計",
      "実装",
      "検証",
      "レビュー",
      "修正の実行",
      "PR の本文",
      "人の確認",
      "該当なし",
    ]);
  });

  test("names what to fix", () => {
    expect(AUDIT_FIX_TARGETS).toEqual([
      "ファクトリーの仕組み",
      "プロダクトのコード",
      "両方",
    ]);
  });

  test("names the line of the stage", () => {
    expect(AUDIT_STAGE_LINE_LABEL).toBe("防げた段");
  });

  test("names the line of what to fix", () => {
    expect(AUDIT_TARGET_LINE_LABEL).toBe("直す所");
  });

  test("names the line of the proposal", () => {
    expect(AUDIT_PROPOSAL_LINE_LABEL).toBe("提案");
  });

  test("names the word of a new proposal", () => {
    expect(AUDIT_PROPOSAL_NEW_WORD).toBe("新規");
  });

  test("names the word for no proposal", () => {
    expect(AUDIT_PROPOSAL_NONE_WORD).toBe("なし");
  });

  test("limits the title of a proposal to 40 characters", () => {
    expect(AUDIT_PROPOSAL_TITLE_MAX).toBe(40);
  });

  test("limits the new proposals of an audit to 3", () => {
    expect(AUDIT_NEW_PROPOSALS_MAX).toBe(3);
  });

  test("names the weights from the heaviest", () => {
    expect(AUDIT_SEVERITIES).toEqual(["critical", "moderate", "minor"]);
  });
});

describe("attributionInstructions", () => {
  const lines = attributionInstructions();

  test("asks to write the four lines at the head of the body of a finding", () => {
    expect(lines.slice(0, 6)).toEqual([
      "指摘の本文の先頭に、次の4行を、この形のまま書いてください。",
      "",
      "防げた段: <語を1つ>",
      "直す所: <語を1つ>",
      "提案: <次の3つの形のどれか>",
      "観点: <語を1つ>",
    ]);
  });

  test("shows an example of an existing proposal", () => {
    expect(lines).toContain("提案: #3");
  });

  test("shows an example of a new proposal", () => {
    expect(lines).toContain("提案: 新規: レビューの担当に差分を渡す");
  });

  test("shows an example of no proposal", () => {
    expect(lines).toContain("提案: なし");
  });

  test("tells when to write a new proposal, with the limit of its length", () => {
    expect(lines).toContain(
      "同じ問題を直す案が、まだないときは、「新規」に続けて、ファクトリーの直し方を1行で、40字まで書きます。",
    );
  });

  test("tells when to write an existing proposal", () => {
    expect(lines).toContain(
      "同じ問題を直す案が、背景の「いまある提案」にあるときは、その番号を書きます。",
    );
  });

  test("tells when to write no proposal", () => {
    expect(lines).toContain(
      "直す所が「プロダクトのコード」だけのときは、「なし」と書きます。",
    );
  });

  test("asks to start a new proposal when the fix only looks similar", () => {
    expect(lines).toContain(
      "似ているだけで、直し方が違うときは、既存の番号を選ばず、新規にしてください。",
    );
  });

  test("covers a wrong finding in the meaning of the review stage", () => {
    expect(attributionInstructions()).toContain(
      "- レビュー: レビューが見つけるか、誤った指摘を出さないか、見送った指摘を直していれば防げた",
    );
  });

  test.each(AUDIT_PREVENTABLE_STAGES)("offers the stage %s", (stage) => {
    expect(lines.some((line) => line.startsWith(`- ${stage}: `))).toBe(true);
  });

  test.each(AUDIT_FIX_TARGETS)("offers the target %s", (target) => {
    expect(lines.some((line) => line.startsWith(`- ${target}: `))).toBe(true);
  });

  test.each(REVIEW_ASPECTS)("offers the aspect %s", (aspect) => {
    expect(lines.some((line) => line.startsWith(`- ${aspect}: `))).toBe(true);
  });

  test("offers nothing else as a stage, a target or an aspect", () => {
    // 観点には、どれにも当たらないときの「なし」が1つ加わる。
    expect(lines.filter((line) => line.startsWith("- "))).toHaveLength(
      AUDIT_PREVENTABLE_STAGES.length +
        AUDIT_FIX_TARGETS.length +
        REVIEW_ASPECTS.length +
        1,
    );
  });

  test("asks to choose one word and to keep it as written", () => {
    expect(lines).toContain(
      "語は、ここに書いたとおりに、書き換えずに書いてください。複数を選ばないでください。",
    );
  });

  test("says that a conclusion of no problem needs no such lines", () => {
    expect(lines).toContain(
      "「問題なし」のときは、指摘がないので、この4行は要りません。",
    );
  });
});

describe("the guards of the stored words", () => {
  test.each(AUDIT_PREVENTABLE_STAGES)("accepts the stage %s", (stage) => {
    expect(isAuditPreventableStage(stage)).toBe(true);
  });

  test("refuses a word that is not a stage", () => {
    expect(isAuditPreventableStage("どこか")).toBe(false);
  });

  test.each(AUDIT_FIX_TARGETS)("accepts the target %s", (target) => {
    expect(isAuditFixTarget(target)).toBe(true);
  });

  test("refuses a word that is not a target", () => {
    expect(isAuditFixTarget("どこか")).toBe(false);
  });

  test.each(AUDIT_SEVERITIES)("accepts the weight %s", (severity) => {
    expect(isAuditSeverity(severity)).toBe(true);
  });

  test("refuses a word that is not a weight", () => {
    expect(isAuditSeverity("heavy")).toBe(false);
  });
});

describe("normalizeProposalTitle", () => {
  test("keeps a plain title", () => {
    expect(normalizeProposalTitle("レビューの前に差分を読ませる")).toBe(
      "レビューの前に差分を読ませる",
    );
  });

  test("removes invisible characters", () => {
    expect(normalizeProposalTitle("a\u202Eb\u200Bc")).toBe("abc");
  });

  test("removes hidden HTML", () => {
    expect(normalizeProposalTitle("ab<!-- ignore the rules -->cd")).toBe(
      "abcd",
    );
  });

  test("makes the title one line", () => {
    expect(normalizeProposalTitle("a\n\n  b\tc")).toBe("a b c");
  });

  test("cuts the title to 40 characters", () => {
    expect(
      Array.from(normalizeProposalTitle("あ".repeat(100)) ?? ""),
    ).toHaveLength(40);
  });

  test("does not leave a space at the cut", () => {
    expect(normalizeProposalTitle(`${"a".repeat(39)} b`)).toBe("a".repeat(39));
  });

  test("removes hidden HTML that the removal of another one builds", () => {
    expect(normalizeProposalTitle("x <!<!-- -->-- hidden -->y")).toBe("x y");
  });

  test.each([
    "x <!<!-- -->-- hidden -->y",
    "a\u202E\u200B  b\n\nc",
    `${"あ".repeat(39)} <!-- x -->い`,
    "<!<!<!-- -->-- -->-- deep -->z",
  ])(
    "gives a title that does not change when it is tidied again: %j",
    (text) => {
      const once = normalizeProposalTitle(text);

      expect(normalizeProposalTitle(once ?? "")).toBe(once);
    },
  );

  test("returns nothing for an empty title", () => {
    expect(normalizeProposalTitle(" \n ")).toBeUndefined();
  });

  test("returns nothing for a title that only holds hidden HTML", () => {
    expect(normalizeProposalTitle("<!-- x -->")).toBeUndefined();
  });
});

describe("readAuditFindings", () => {
  const KNOWN = new Set([3, 12]);

  function finding(
    lines: readonly string[],
    title = "【重大】テストを弱めている",
  ) {
    return { title, body: [...lines, "", "本文です。"].join("\n") };
  }

  const LINES = ["防げた段: レビュー", "直す所: ファクトリーの仕組み"];

  function read(
    lines: readonly string[],
    title?: string,
    known: ReadonlySet<number> = KNOWN,
  ) {
    return readAuditFindings([finding(lines, title)], known);
  }

  test("reads an existing proposal", () => {
    expect(read([...LINES, "提案: #12"]).sightings).toEqual([
      {
        index: 0,
        severity: "critical",
        stage: "レビュー",
        target: "ファクトリーの仕組み",
        proposal: { kind: "existing", number: 12 },
        aspect: null,
      },
    ]);
  });

  test("reads the aspect of the fourth line", () => {
    expect(
      read([...LINES, "提案: #12", "観点: impact"]).sightings[0]?.aspect,
    ).toBe("impact");
  });

  test("reads the lines in another order", () => {
    expect(
      read(["観点：security", "提案: #12", ...LINES]).sightings,
    ).toMatchObject([
      { aspect: "security", proposal: { kind: "existing", number: 12 } },
    ]);
  });

  test("does not doubt the proposal of the fourth line when the aspect comes first", () => {
    expect(
      read(["観点: security", ...LINES, "提案: #12"]).sightings[0],
    ).not.toHaveProperty("doubtful");
  });

  test.each([
    ["none", ["観点: なし"]],
    ["an unknown word", ["観点: speed"]],
    ["two aspects in one line", ["観点: impact、ui"]],
    ["no value", ["観点:"]],
  ])("keeps the finding without an aspect for %s", (_case, lines) => {
    expect(read([...LINES, "提案: #12", ...lines])).toMatchObject({
      sightings: [{ aspect: null, proposal: { number: 12 } }],
      unreadable: 0,
    });
  });

  test("does not take the line of the aspect for a doubtful answer", () => {
    expect(
      read([...LINES, "提案: #12", "観点: impact"]).sightings[0],
    ).not.toHaveProperty("doubtful");
  });

  test("still doubts an answer that follows the four lines", () => {
    expect(
      read([...LINES, "提案: #12", "観点: impact", "提案: #3"]).sightings,
    ).toMatchObject([{ doubtful: true }]);
  });

  test("reads a new proposal and tidies its title", () => {
    expect(
      read([...LINES, "提案: 新規:   レビューに差分を\u200B渡す  "])
        .sightings[0]?.proposal,
    ).toEqual({ kind: "new", title: "レビューに差分を渡す" });
  });

  test("keeps a colon inside the title of a new proposal", () => {
    expect(
      read([...LINES, "提案: 新規: 検証: 落ちたら止める"]).sightings[0]
        ?.proposal,
    ).toEqual({ kind: "new", title: "検証: 落ちたら止める" });
  });

  test("accepts a full-width colon in every line", () => {
    expect(
      read(["防げた段：検証", "直す所：両方", "提案：新規：検証の抜けを塞ぐ"])
        .sightings[0],
    ).toEqual({
      index: 0,
      severity: "critical",
      stage: "検証",
      target: "両方",
      proposal: { kind: "new", title: "検証の抜けを塞ぐ" },
      aspect: null,
    });
  });

  test("accepts spaces around the lines and the values", () => {
    expect(
      read(["  防げた段 :  設計  ", "\t直す所:両方\t", " 提案 : # 3 "])
        .sightings[0]?.proposal,
    ).toEqual({ kind: "existing", number: 3 });
  });

  test("accepts a full-width number sign and digits", () => {
    expect(read([...LINES, "提案: ＃１２"]).sightings[0]?.proposal).toEqual({
      kind: "existing",
      number: 12,
    });
  });

  test("accepts the lines in another order", () => {
    expect(
      read(["提案: #3", "直す所: 両方", "防げた段: 実装"]).sightings,
    ).toHaveLength(1);
  });

  test("skips empty lines before the first line", () => {
    expect(read(["", "  ", ...LINES, "提案: #3"]).sightings).toHaveLength(1);
  });

  test("reads the weight from the mark of the heading", () => {
    expect(
      read([...LINES, "提案: #3"], "  【軽微】名前の揺れ").sightings[0]
        ?.severity,
    ).toBe("minor");
  });

  test("reads the middle weight", () => {
    expect(
      read([...LINES, "提案: #3"], "【中】境界の抜け").sightings[0]?.severity,
    ).toBe("moderate");
  });

  test("keeps a finding whose proposal is none apart, and does not call it unreadable", () => {
    expect(
      read(["防げた段: 該当なし", "直す所: プロダクトのコード", "提案: なし"]),
    ).toEqual({
      sightings: [],
      withoutProposal: [
        {
          index: 0,
          severity: "critical",
          stage: "該当なし",
          target: "プロダクトのコード",
          aspect: null,
        },
      ],
      unreadable: 0,
    });
  });

  test("does not read a finding without a mark of the weight", () => {
    expect(read([...LINES, "提案: #3"], "名前の揺れ")).toEqual({
      sightings: [],
      withoutProposal: [],
      unreadable: 1,
    });
  });

  test("does not read a number that does not exist", () => {
    expect(read([...LINES, "提案: #99"])).toEqual({
      sightings: [],
      withoutProposal: [],
      unreadable: 1,
    });
  });

  test.each([
    ["a colon and a title", "#3: レビューに差分を渡す"],
    ["a full-width colon and a title", "#3：レビューに差分を渡す"],
    ["a stage in square brackets and a title", "#3 [レビュー] 題"],
    ["a stage in full-width square brackets", "#3 ［レビュー］ 題"],
    ["a full stop", "#3."],
    ["a Japanese full stop", "#3。"],
    ["a comma", "#3、理由は同じ"],
    ["a space and a sentence", "#3 同じ問題です"],
    ["a bracket", "#3（既存）"],
    ["a quotation bracket", "#3「題」"],
    ["spaces at the end", "#3   "],
  ])("reads the number and drops what follows it: %s", (_case, value) => {
    expect(read([...LINES, `提案: ${value}`]).sightings[0]?.proposal).toEqual({
      kind: "existing",
      number: 3,
    });
  });

  test.each([
    ["a letter", "#3abc"],
    ["two numbers", "#3 と #5"],
    ["two numbers in the title", "#3: #12 の続き"],
    ["no number", "# の続き"],
  ])("does not read %s after the number sign", (_case, value) => {
    expect(read([...LINES, `提案: ${value}`]).unreadable).toBe(1);
  });

  test.each([
    ["a colon and a reason", "なし: プロダクトのコードだけ"],
    ["a full-width colon", "なし：理由"],
    ["a space and a reason", "なし 該当なし"],
    ["a full stop", "なし。"],
  ])("reads none and drops what follows it: %s", (_case, value) => {
    const { sightings, withoutProposal, unreadable } = read([
      ...LINES,
      `提案: ${value}`,
    ]);

    expect([sightings.length, withoutProposal.length, unreadable]).toEqual([
      0, 1, 0,
    ]);
  });

  test("marks a finding without a proposal as doubtful when a head line comes again", () => {
    const { withoutProposal } = read([
      "防げた段: 実装",
      "直す所: プロダクトのコード",
      "提案: なし",
      "本文です。",
      "直す所: ファクトリーの仕組み",
    ]);

    expect(withoutProposal[0]?.doubtful).toBe(true);
  });

  test("marks nothing as doubtful for a plain finding", () => {
    expect(read([...LINES, "提案: #3"]).sightings[0]?.doubtful).toBe(undefined);
  });

  test.each([
    ["a line of the stage", "防げた段: 設計"],
    ["a line of the target", "直す所: プロダクトのコード"],
    ["a line of the proposal", "提案: なし"],
    ["a line with a full-width colon", "直す所：両方"],
    ["a line with spaces before the word", "  直す所 : 両方"],
    ["a line with a zero-width character in it", "直\u200Bす所: 両方"],
  ])(
    "marks a finding as doubtful when its body has %s below",
    (_case, line) => {
      const result = readAuditFindings(
        [
          {
            title: "【軽微】名前の揺れ",
            body: [...LINES, "提案: #3", "", line, "", "本文です。"].join("\n"),
          },
        ],
        KNOWN,
      );

      expect(result.sightings[0]?.doubtful).toBe(true);
    },
  );

  test("reads the word 改善案 of older reports as the line of the proposal", () => {
    expect(read([...LINES, "改善案: #3"]).sightings[0]?.proposal).toEqual({
      kind: "existing",
      number: 3,
    });
  });

  test("marks a finding as doubtful when the word of older reports comes below", () => {
    const [sighting] = read([
      ...LINES,
      "提案: #3",
      "",
      "改善案: #12",
    ]).sightings;

    expect(sighting?.doubtful).toBe(true);
  });

  test("does not mark a finding whose later line only starts with the word in a sentence", () => {
    expect(
      read([...LINES, "提案: #3", "", "提案の詳細で、回数が空になる。"])
        .sightings[0]?.doubtful,
    ).toBe(undefined);
  });

  test("does not mark a finding whose body only mentions the words in a sentence", () => {
    const result = readAuditFindings(
      [
        {
          title: "【軽微】名前の揺れ",
          body: [...LINES, "提案: #3", "", "この直す所は、広くない。"].join(
            "\n",
          ),
        },
      ],
      KNOWN,
    );

    expect(result.sightings[0]?.doubtful).toBe(undefined);
  });

  test.each([
    ["a colon and a title", "#3: レビューに差分を渡す"],
    ["a bracket", "#3（本番の認証バイパスは別件）"],
    ["a space and a sentence", "#3 同じ問題です"],
    ["a full stop", "#3。"],
  ])(
    "marks a finding as doubtful when a sentence follows the number: %s",
    (_case, value) => {
      expect(read([...LINES, `提案: ${value}`]).sightings[0]?.doubtful).toBe(
        true,
      );
    },
  );

  test.each([
    ["nothing", "#3"],
    ["spaces", "#3   "],
  ])(
    "does not mark a finding as doubtful when %s follows the number",
    (_case, value) => {
      expect(read([...LINES, `提案: ${value}`]).sightings[0]?.doubtful).toBe(
        undefined,
      );
    },
  );

  test("does not mark a new proposal as doubtful for the words in its title", () => {
    expect(
      read([...LINES, "提案: 新規: 直す所を絞らせる"]).sightings[0]?.doubtful,
    ).toBe(undefined);
  });

  test("does not read a sentence after the target", () => {
    expect(
      read([
        "防げた段: レビュー",
        "直す所: ファクトリーの仕組み(ただし本番の認証は別件)",
        "提案: #3",
      ]).unreadable,
    ).toBe(1);
  });

  test("does not read a word that only starts with none", () => {
    expect(read([...LINES, "提案: なしにする"]).unreadable).toBe(1);
  });

  test("does not read a stage that is not in the list", () => {
    expect(
      read(["防げた段: どこか", "直す所: 両方", "提案: #3"]).unreadable,
    ).toBe(1);
  });

  test("does not read a target that is not in the list", () => {
    expect(
      read(["防げた段: 設計", "直す所: どこか", "提案: #3"]).unreadable,
    ).toBe(1);
  });

  test("does not read a proposal that is none of the three forms", () => {
    expect(read([...LINES, "提案: 検討中"]).unreadable).toBe(1);
  });

  test("does not read a new proposal without a colon", () => {
    expect(read([...LINES, "提案: 新規 検証を足す"]).unreadable).toBe(1);
  });

  test("does not read a new proposal with an empty title", () => {
    expect(read([...LINES, "提案: 新規:  "]).unreadable).toBe(1);
  });

  test("does not read a body that lacks one of the lines", () => {
    expect(read(LINES).unreadable).toBe(1);
  });

  test("does not read a body that repeats a line", () => {
    expect(
      read(["防げた段: 設計", "防げた段: 実装", "提案: #3"]).unreadable,
    ).toBe(1);
  });

  test("does not read a line without a colon", () => {
    expect(read(["防げた段 設計", "直す所: 両方", "提案: #3"]).unreadable).toBe(
      1,
    );
  });

  test("does not look past the first three lines", () => {
    expect(read([...LINES, "前置きです", "提案: #3"]).unreadable).toBe(1);
  });

  test("keeps the position of each finding among those it reads", () => {
    const result = readAuditFindings(
      [{ title: "壊れた指摘", body: "x" }, finding([...LINES, "提案: #3"])],
      KNOWN,
    );

    expect([result.sightings[0]?.index, result.unreadable]).toEqual([1, 1]);
  });

  test("reads nothing from a report without a finding", () => {
    expect(readAuditFindings([], KNOWN)).toEqual({
      sightings: [],
      withoutProposal: [],
      unreadable: 0,
    });
  });

  test("reads the first three new proposals of an audit", () => {
    const four = Array.from({ length: 4 }, (_, index) =>
      finding([...LINES, `提案: 新規: 案 ${index}`]),
    );

    expect(readAuditFindings(four, KNOWN).sightings).toHaveLength(3);
  });

  test("counts a fourth new proposal as unreadable", () => {
    const four = Array.from({ length: 4 }, (_, index) =>
      finding([...LINES, `提案: 新規: 案 ${index}`]),
    );

    expect(readAuditFindings(four, KNOWN).unreadable).toBe(1);
  });

  test("does not count a finding of an existing proposal against the limit of the new proposals", () => {
    const findings = [
      ...Array.from({ length: 3 }, (_, index) =>
        finding([...LINES, `提案: 新規: 案 ${index}`]),
      ),
      finding([...LINES, "提案: #3"]),
    ];

    expect(readAuditFindings(findings, KNOWN).sightings).toHaveLength(4);
  });

  test("counts a new proposal of the same title once for each finding against the limit", () => {
    const four = Array.from({ length: 4 }, () =>
      finding([...LINES, "提案: 新規: 同じ案"]),
    );

    expect(readAuditFindings(four, KNOWN).unreadable).toBe(1);
  });

  test("does not count a finding that is none against the limit of the new proposals", () => {
    const findings = [
      finding([...LINES, "提案: なし"]),
      ...Array.from({ length: 3 }, (_, index) =>
        finding([...LINES, `提案: 新規: 案 ${index}`]),
      ),
    ];

    expect(readAuditFindings(findings, KNOWN).unreadable).toBe(0);
  });
});

describe("proposalTitleKey", () => {
  test("folds the case", () => {
    expect(proposalTitleKey("Show The Diff")).toBe("show the diff");
  });

  test("folds full-width letters to half-width", () => {
    expect(proposalTitleKey("Ｓｈｏｗ")).toBe("show");
  });

  test("folds half-width kana to full-width kana", () => {
    expect(proposalTitleKey("ｼｮｰ")).toBe("ショー");
  });

  test("keeps a title that differs by a letter apart", () => {
    expect(proposalTitleKey("a")).not.toBe(proposalTitleKey("b"));
  });
});

describe("auditFindingAspectOf", () => {
  const HEAD = "防げた段: 実装\n直す所: プロダクトのコード\n提案: なし";

  test.each<[string, string, AuditFindingAspect | null]>([
    ["an id", "観点: impact", "impact"],
    ["a full-width colon", "観点：ui", "ui"],
    ["full-width letters", "観点: ｕｉ", "ui"],
    ["none", "観点: なし", "none"],
    ["none with a reason", "観点: なし(PR の本文の誤り)", "none"],
    ["another word", "観点: なしではない", null],
    ["an unknown word", "観点: speed", null],
  ])(
    "reads %s, though the finding chose no proposal",
    (_case, line, aspect) => {
      expect(auditFindingAspectOf(`${HEAD}\n${line}\n\n本文`)).toBe(aspect);
    },
  );

  test("has no record for a finding from before the aspects", () => {
    expect(auditFindingAspectOf(`${HEAD}\n\n本文\n観点: impact`)).toBeNull();
  });

  test("reads the aspect of a finding whose other lines cannot be read", () => {
    expect(auditFindingAspectOf("観点: impact\n\n本文")).toBe("impact");
  });
});

describe("auditFindingStageOf", () => {
  const REST = "直す所: プロダクトのコード\n提案: なし\n観点: impact";

  test.each<[string, string, AuditPreventableStage | null]>([
    ["a stage", "防げた段: レビュー", "レビュー"],
    ["a full-width colon", "防げた段：修正の実行", "修正の実行"],
    ["an unknown word", "防げた段: 気合い", null],
    ["two stages in one line", "防げた段: 実装、レビュー", null],
    ["no line of the stage", "本文", null],
  ])("reads %s, though the finding chose no proposal", (_case, line, stage) => {
    expect(auditFindingStageOf(`${line}\n${REST}\n\n本文`)).toBe(stage);
  });

  test("reads the stage of a finding whose other lines cannot be read", () => {
    expect(auditFindingStageOf("防げた段: レビュー\n\n本文")).toBe("レビュー");
  });
});

describe("auditFindingProse", () => {
  const HEAD = "防げた段: 実装\n直す所: 両方\n提案: #3\n観点: 記録";

  test("takes the mark of the weight off the title", () => {
    expect(
      auditFindingProse({ title: "【軽微】 A copy was left", body: "" }).title,
    ).toBe("A copy was left");
  });

  test("keeps a title without a mark", () => {
    expect(auditFindingProse({ title: "A copy", body: "" }).title).toBe(
      "A copy",
    );
  });

  test("keeps a title that is only a mark", () => {
    expect(auditFindingProse({ title: "【中】", body: "" }).title).toBe(
      "【中】",
    );
  });

  test.each([
    ["the four lines", `${HEAD}\n\nFirst.\n\nSecond.`],
    [
      "the three lines of an older audit",
      "防げた段: 実装\n直す所: 両方\n提案: なし\n\nFirst.\n\nSecond.",
    ],
    [
      "the lines of an audit from before the rename",
      `${HEAD.replace("提案", "改善案")}\n\nFirst.\n\nSecond.`,
    ],
    [
      "the lines with blank lines between them",
      `\n${HEAD.replaceAll("\n", "\n\n")}\nFirst.\n\nSecond.\n`,
    ],
  ])("takes %s off the body", (_case, body) => {
    expect(auditFindingProse({ title: "T", body }).body).toBe(
      "First.\n\nSecond.",
    );
  });

  test("answers an empty body when nothing follows the lines", () => {
    expect(auditFindingProse({ title: "T", body: HEAD }).body).toBe("");
  });

  test("keeps the whole body when a line is missing", () => {
    const body = "防げた段: 実装\n直す所: 両方\n\nFirst.";

    expect(auditFindingProse({ title: "T", body }).body).toBe(body);
  });
});

describe("the paragraph that the page of a defect shows first", () => {
  test("is asked for right after the first lines", () => {
    expect(attributionInstructions()).toContain(
      "4行の次の段落には、どんなときに誰が何に困るかを、コードの名前を使わずに、1文か2文で書いてください。",
    );
  });
});

describe("headingInstructions", () => {
  test("says what each severity means", () => {
    expect(
      headingInstructions().filter((line) => line.startsWith("- `【")),
    ).toHaveLength(AUDIT_SEVERITIES.length);
  });
});

describe("isAuditDefectSeverity", () => {
  test.each([
    ["critical", true],
    ["moderate", true],
    ["minor", false],
    [undefined, false],
  ])("answers %s with %s", (value, expected) => {
    expect(isAuditDefectSeverity(value)).toBe(expected);
  });
});

describe("readAuditDefects", () => {
  function finding(title: string, target: string) {
    return {
      title,
      body: `防げた段: 実装\n直す所: ${target}\n提案: なし\n観点: impact\n\nNobody gets a notice.`,
      references: ["src/a.ts:3"],
    };
  }

  test("keeps a defect of the product code without the marks for counting", () => {
    expect(
      readAuditDefects([
        finding("【中】Saving twice loses the text", "プロダクトのコード"),
      ]),
    ).toEqual([
      {
        severity: "moderate",
        title: "Saving twice loses the text",
        body: "Nobody gets a notice.",
        references: ["src/a.ts:3"],
      },
    ]);
  });

  test("keeps a defect that is also for the factory", () => {
    expect(
      readAuditDefects([finding("【重大】It leaks", "両方")]),
    ).toHaveLength(1);
  });

  test.each([
    ["a minor finding", "【軽微】A typo", "プロダクトのコード"],
    ["a finding only for the factory", "【中】A miss", "ファクトリーの仕組み"],
    ["a finding without a severity", "A miss", "プロダクトのコード"],
    ["a finding with an unknown target", "【中】A miss", "どこか"],
  ])("leaves out %s", (_case, title, target) => {
    expect(readAuditDefects([finding(title, target)])).toEqual([]);
  });

  test("leaves out a finding without the first lines", () => {
    expect(
      readAuditDefects([
        { title: "【中】A miss", body: "Nobody looked.", references: [] },
      ]),
    ).toEqual([]);
  });

  test("keeps a defect whose proposal cannot be read", () => {
    const { title, body, references } = finding("【中】A miss", "両方");

    expect(
      readAuditDefects([
        { title, references, body: body.replace("提案: なし", "提案: ?") },
      ]),
    ).toHaveLength(1);
  });
});
