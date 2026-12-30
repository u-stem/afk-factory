import { describe, expect, test } from "bun:test";

import {
  AUDIT_CONTRAST_WORDS,
  AUDIT_FINDING_WORDS,
  AUDIT_FIX_TARGET_FACTORY,
  AUDIT_FIX_TARGET_PRODUCT,
  AUDIT_SEVERITY_MARKS,
  AUDIT_STAGE_NOT_APPLICABLE,
  AUDIT_VERDICT_CLEAN,
  AUDIT_VERDICT_FOUND,
  isCleanAudit,
  isRecordedAudit,
} from "@/server/domain/audit-verdict";
import type { InvestigationReport } from "@/server/domain/investigation";

const CLEAN: InvestigationReport = {
  overview: "The diff and the review were read.",
  conclusion: "問題なし。差分は頼みのとおりでした",
  confidence: "high",
  confidenceReason: "I read the diff and ran the tests.",
  findings: [],
  scope: ["Read the diff"],
  unverified: [],
  nextSteps: [],
  unstructured: false,
  truncated: false,
};

describe("the words of the verdict", () => {
  test("names the conclusion without a finding", () => {
    expect(AUDIT_VERDICT_CLEAN).toBe("問題なし");
  });

  test("names the conclusion with a finding", () => {
    expect(AUDIT_VERDICT_FOUND).toBe("指摘あり");
  });

  test("names the marks of the weight in the order of the weight", () => {
    expect(AUDIT_SEVERITY_MARKS).toEqual(["【重大】", "【中】", "【軽微】"]);
  });

  test("names the words that mean a finding", () => {
    expect(AUDIT_FINDING_WORDS).toEqual(["指摘あり", "重大", "軽微", "【中】"]);
  });

  test("names the words of a contrast", () => {
    expect(AUDIT_CONTRAST_WORDS).toEqual([
      "ただし",
      "しかし",
      "ものの",
      "一方で",
    ]);
  });
});

describe("isCleanAudit", () => {
  test("accepts a report that starts with the clean conclusion and has no finding", () => {
    expect(isCleanAudit(CLEAN)).toBe(true);
  });

  test("accepts a medium confidence", () => {
    expect(isCleanAudit({ ...CLEAN, confidence: "medium" })).toBe(true);
  });

  test("accepts a report that lists what it did not verify", () => {
    expect(isCleanAudit({ ...CLEAN, unverified: ["The runners"] })).toBe(true);
  });

  test.each([
    ["a bracket before the word", "「問題なし」。見た範囲に問題はありません"],
    ["spaces before the word", "  問題なし。"],
    ["a line break after the word", "問題なし\n見た範囲を書く"],
    ["only the word", "問題なし"],
    ["a colon after the word", "問題なし: 見た範囲に問題はない"],
  ])("accepts the conclusion with %s", (_case, conclusion) => {
    expect(isCleanAudit({ ...CLEAN, conclusion })).toBe(true);
  });

  test.each([
    ["the other conclusion", "指摘あり。1件の欠陥を見つけました"],
    ["a word before the clean one", "ほぼ問題なし。ただ1件ある"],
    ["a denial that follows the word", "問題なしとは言えません"],
    ["an empty conclusion", ""],
  ])("refuses %s", (_case, conclusion) => {
    expect(isCleanAudit({ ...CLEAN, conclusion })).toBe(false);
  });

  test.each([
    [
      "an exception after a contrast word",
      "問題なし。ただし auth.ts:42 で認可が抜けています。",
    ],
    [
      "the other conclusion on the next line",
      "問題なし\n指摘あり: 認可が抜けている",
    ],
    [
      "the other conclusion with a zero-width character in it",
      "問題なし\n指\u200b摘あり",
    ],
    [
      "the other conclusion with a full-width space in it",
      "問題なし\n指　摘あり",
    ],
    ["the other conclusion with a line break in it", "問題なし\n指\n摘あり"],
    [
      "a heavy mark of the weight",
      "問題なし。ただ【重大】な欠陥は見つからなかった",
    ],
    ["the word of a mark", "問題なし。重大な問題はない"],
    ["the word of a light mark", "問題なし。軽微な点はない"],
    ["a middle mark", "問題なし。【中】はない"],
    ["a contrast word", "問題なし。しかし確認できていない所がある"],
    [
      "a contrast with a result",
      "問題なし。動かしたものの、結果は読めていない",
    ],
    ["a contrast with the other side", "問題なし。一方で、設定は読めていない"],
  ])("refuses a conclusion with %s", (_case, conclusion) => {
    expect(isCleanAudit({ ...CLEAN, conclusion })).toBe(false);
  });

  test("refuses a report that has a finding that is only a record of what was seen", () => {
    const report = {
      ...CLEAN,
      findings: [
        {
          title: "指摘なし: 認可の確認",
          body: "The checks are in place.",
          references: ["src/auth.ts:42"],
        },
      ],
    };

    expect(isCleanAudit(report)).toBe(false);
  });

  test.each([
    ["low", "low"],
    ["none", null],
  ] as const)("refuses a confidence that is %s", (_case, confidence) => {
    expect(isCleanAudit({ ...CLEAN, confidence })).toBe(false);
  });

  test("refuses a report that has no form", () => {
    expect(isCleanAudit({ ...CLEAN, unstructured: true })).toBe(false);
  });

  test("refuses a report that lost a part to the limits", () => {
    expect(isCleanAudit({ ...CLEAN, truncated: true })).toBe(false);
  });
});

describe("isRecordedAudit", () => {
  const FINDING = {
    title: "【中】 A boundary is not checked",
    body: "防げた段: レビュー\n直す所: ファクトリーの仕組み",
    references: ["src/a.ts:1"],
  };
  const FOUND: InvestigationReport = {
    ...CLEAN,
    conclusion: "指摘あり。1件の欠陥を見つけました",
    findings: [FINDING],
  };
  const FACTORY = {
    stage: "レビュー",
    target: AUDIT_FIX_TARGET_FACTORY,
  } as const;
  const PRODUCT = {
    stage: "実装",
    target: AUDIT_FIX_TARGET_PRODUCT,
  } as const;
  const NOTHING = { sightings: [], withoutProposal: [], unreadable: 0 };
  const READ = { ...NOTHING, sightings: [FACTORY] };

  test.each([
    ["a finding of the factory with a proposal", READ],
    [
      "a finding of both with a proposal",
      { ...NOTHING, sightings: [{ ...FACTORY, target: "両方" }] },
    ],
    [
      "a finding of the product without a proposal",
      { ...NOTHING, withoutProposal: [PRODUCT] },
    ],
    [
      "a finding of the product that no stage could prevent",
      {
        ...NOTHING,
        withoutProposal: [{ ...PRODUCT, stage: AUDIT_STAGE_NOT_APPLICABLE }],
      },
    ],
    [
      "findings of the factory and of the product",
      { ...READ, withoutProposal: [PRODUCT] },
    ],
  ] as const)("accepts %s", (_case, reading) => {
    expect(isRecordedAudit(FOUND, reading)).toBe(true);
  });

  test.each([
    ["a finding that could not be read", { ...READ, unreadable: 1 }],
    [
      "a finding of the factory without a proposal",
      { ...READ, withoutProposal: [FACTORY] },
    ],
    [
      "a finding of both without a proposal",
      { ...READ, withoutProposal: [{ ...FACTORY, target: "両方" }] },
    ],
    [
      "a finding of the factory that no stage could prevent",
      {
        ...NOTHING,
        sightings: [FACTORY, { ...FACTORY, stage: AUDIT_STAGE_NOT_APPLICABLE }],
      },
    ],
    [
      "a doubtful finding with a proposal",
      { ...NOTHING, sightings: [FACTORY, { ...FACTORY, doubtful: true }] },
    ],
    [
      "a doubtful finding without a proposal",
      { ...READ, withoutProposal: [{ ...PRODUCT, doubtful: true }] },
    ],
  ] as const)("leaves %s to a person", (_case, reading) => {
    expect(isRecordedAudit(FOUND, reading)).toBe(false);
  });

  test.each([
    ["a medium confidence", { confidence: "medium" }],
    ["any conclusion", { conclusion: "問題なし。" }],
    [
      "a report that says there is nothing critical",
      { conclusion: "指摘あり。軽微が1件で、重大と中はない" },
    ],
  ] as const)("accepts %s", (_case, change) => {
    expect(isRecordedAudit({ ...FOUND, ...change }, READ)).toBe(true);
  });

  test.each([
    ["a report that has no form", { unstructured: true }],
    ["a report that lost a part to the limits", { truncated: true }],
    ["a low confidence", { confidence: "low" }],
    ["no confidence", { confidence: null }],
    ["no finding", { findings: [] }],
  ] as const)("leaves %s to a person", (_case, change) => {
    expect(isRecordedAudit({ ...FOUND, ...change }, READ)).toBe(false);
  });

  test.each([
    ["the conclusion", { conclusion: "指摘あり。【重大】が1件" }],
    ["the overview", { overview: "【重大】な点を読んだ" }],
    ["the reason of the confidence", { confidenceReason: "【重大】を見た" }],
    ["the scope", { scope: ["【重大】を読んだ"] }],
    ["what was not verified", { unverified: ["【重大】は動かしていない"] }],
    ["the next steps", { nextSteps: ["【重大】を塞ぐ"] }],
    [
      "the heading of a finding next to a lighter mark",
      { findings: [{ ...FINDING, title: "【軽微】【重大】迂回できる" }] },
    ],
    [
      "the body of a finding",
      { findings: [{ ...FINDING, body: `${FINDING.body}\n【重大】迂回` }] },
    ],
    [
      "the references of a finding",
      { findings: [{ ...FINDING, references: ["【重大】.ts:1"] }] },
    ],
    ["a word split by a zero-width character", { overview: "【重\u200B大】" }],
    ["a word split by spaces", { overview: "【 重 大 】" }],
    ["a word split by a line break", { overview: "【重\n大】" }],
  ])("leaves the critical mark in %s to a person", (_case, change) => {
    expect(isRecordedAudit({ ...FOUND, ...change }, READ)).toBe(false);
  });
});
