import { describe, expect, test } from "bun:test";

import type { AuditSighting } from "@/server/domain/audit-attribution";
import {
  AUDIT_CONTRAST_WORDS,
  AUDIT_FINDING_WORDS,
  AUDIT_FIX_TARGET_FACTORY,
  AUDIT_SEVERITY_MARKS,
  AUDIT_STAGE_NOT_APPLICABLE,
  AUDIT_VERDICT_CLEAN,
  AUDIT_VERDICT_FOUND,
  isCleanAudit,
  isFactoryOnlyAudit,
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
      "問題なし\n指​摘あり",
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

describe("isFactoryOnlyAudit", () => {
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
  const SIGHTING: AuditSighting = {
    index: 0,
    severity: "moderate",
    stage: "レビュー",
    target: "ファクトリーの仕組み",
    proposal: { kind: "new", title: "Show the diff to the review" },
    aspect: null,
  };
  const READ = { sightings: [SIGHTING], unreadable: 0 };

  test("names the word of the target that the factory fixes", () => {
    expect(AUDIT_FIX_TARGET_FACTORY).toBe("ファクトリーの仕組み");
  });

  test("accepts a finding of the factory that is linked to a proposal", () => {
    expect(isFactoryOnlyAudit(FOUND, READ)).toBe(true);
  });

  test("accepts a medium confidence", () => {
    expect(isFactoryOnlyAudit({ ...FOUND, confidence: "medium" }, READ)).toBe(
      true,
    );
  });

  test("accepts a minor finding", () => {
    const minor = { ...SIGHTING, severity: "minor" } as const;

    expect(
      isFactoryOnlyAudit(FOUND, { sightings: [minor], unreadable: 0 }),
    ).toBe(true);
  });

  test("accepts every finding when each is linked to a proposal", () => {
    const second = { ...SIGHTING, index: 1 };

    expect(
      isFactoryOnlyAudit(
        { ...FOUND, findings: [FINDING, FINDING] },
        { sightings: [SIGHTING, second], unreadable: 0 },
      ),
    ).toBe(true);
  });

  test("accepts a finding that links to an existing proposal", () => {
    const existing = {
      ...SIGHTING,
      proposal: { kind: "existing", number: 4 },
    } as const;

    expect(
      isFactoryOnlyAudit(FOUND, { sightings: [existing], unreadable: 0 }),
    ).toBe(true);
  });

  test("does not read the conclusion", () => {
    expect(
      isFactoryOnlyAudit({ ...FOUND, conclusion: "問題なし。" }, READ),
    ).toBe(true);
  });

  test.each([
    ["a report that has no form", { unstructured: true }],
    ["a report that lost a part to the limits", { truncated: true }],
    ["a low confidence", { confidence: "low" }],
    ["no confidence", { confidence: null }],
    ["no finding", { findings: [] }],
  ] as const)("refuses %s", (_case, change) => {
    expect(isFactoryOnlyAudit({ ...FOUND, ...change }, READ)).toBe(false);
  });

  test("refuses a finding that could not be read", () => {
    expect(
      isFactoryOnlyAudit(FOUND, { sightings: [SIGHTING], unreadable: 1 }),
    ).toBe(false);
  });

  test.each([
    ["the product", "プロダクトのコード"],
    ["both", "両方"],
  ] as const)("refuses a finding that fixes %s", (_case, target) => {
    expect(
      isFactoryOnlyAudit(FOUND, {
        sightings: [{ ...SIGHTING, target }],
        unreadable: 0,
      }),
    ).toBe(false);
  });

  test("refuses the audit when only one of the findings fixes the product", () => {
    const product = {
      ...SIGHTING,
      index: 1,
      target: "プロダクトのコード",
    } as const;

    expect(
      isFactoryOnlyAudit(
        { ...FOUND, findings: [FINDING, FINDING] },
        { sightings: [SIGHTING, product], unreadable: 0 },
      ),
    ).toBe(false);
  });

  test("refuses a critical finding", () => {
    const critical = { ...SIGHTING, severity: "critical" } as const;

    expect(
      isFactoryOnlyAudit(FOUND, { sightings: [critical], unreadable: 0 }),
    ).toBe(false);
  });

  test("refuses the audit when only one of the findings is critical", () => {
    const critical = { ...SIGHTING, index: 1, severity: "critical" } as const;

    expect(
      isFactoryOnlyAudit(
        { ...FOUND, findings: [FINDING, FINDING] },
        { sightings: [SIGHTING, critical], unreadable: 0 },
      ),
    ).toBe(false);
  });

  test("names the word of the stage that no stage could prevent", () => {
    expect(AUDIT_STAGE_NOT_APPLICABLE).toBe("該当なし");
  });

  test("refuses a finding whose stage is not applicable, which contradicts the factory as the target", () => {
    const sighting = { ...SIGHTING, stage: "該当なし" } as const;

    expect(
      isFactoryOnlyAudit(FOUND, { sightings: [sighting], unreadable: 0 }),
    ).toBe(false);
  });

  test("refuses a finding that is doubtful in how it was read", () => {
    const doubtful = { ...SIGHTING, doubtful: true } as const;

    expect(
      isFactoryOnlyAudit(FOUND, { sightings: [doubtful], unreadable: 0 }),
    ).toBe(false);
  });

  test("refuses the audit when only one of the findings is doubtful", () => {
    const doubtful = { ...SIGHTING, index: 1, doubtful: true } as const;

    expect(
      isFactoryOnlyAudit(
        { ...FOUND, findings: [FINDING, FINDING] },
        { sightings: [SIGHTING, doubtful], unreadable: 0 },
      ),
    ).toBe(false);
  });

  describe("the word of the critical weight anywhere in the report", () => {
    test.each([
      ["the conclusion", { conclusion: "指摘あり。本番の認可に重大な欠陥" }],
      ["the overview", { overview: "重大な点を読んだ" }],
      [
        "the reason of the confidence",
        { confidenceReason: "重大な点は確かめた" },
      ],
      ["the scope", { scope: ["重大な変更を読んだ"] }],
      ["what was not verified", { unverified: ["重大な経路は動かしていない"] }],
      ["the next steps", { nextSteps: ["重大な穴を塞ぐ"] }],
      [
        "the heading of a finding next to a lighter mark",
        {
          findings: [{ ...FINDING, title: "【軽微】【重大】認証を迂回できる" }],
        },
      ],
      [
        "the body of a finding",
        {
          findings: [
            { ...FINDING, body: `${FINDING.body}\n【重大】認証を迂回できる` },
          ],
        },
      ],
      [
        "the references of a finding",
        { findings: [{ ...FINDING, references: ["重大.ts:1"] }] },
      ],
      [
        "the word with a zero-width character in it",
        { conclusion: "重\u200B大な欠陥" },
      ],
      ["the word with spaces in it", { conclusion: "重 大な欠陥" }],
      ["the word with a line break in it", { conclusion: "重\n大な欠陥" }],
    ] as const)("refuses the word in %s", (_case, change) => {
      expect(isFactoryOnlyAudit({ ...FOUND, ...change }, READ)).toBe(false);
    });

    test("accepts a report that does not have the word", () => {
      expect(
        isFactoryOnlyAudit({ ...FOUND, nextSteps: ["軽微な整形を直す"] }, READ),
      ).toBe(true);
    });
  });

  test("refuses a finding that is not linked to any proposal", () => {
    expect(isFactoryOnlyAudit(FOUND, { sightings: [], unreadable: 0 })).toBe(
      false,
    );
  });

  test("refuses the audit when only one of the findings is linked to a proposal", () => {
    expect(
      isFactoryOnlyAudit(
        { ...FOUND, findings: [FINDING, FINDING] },
        { sightings: [SIGHTING], unreadable: 0 },
      ),
    ).toBe(false);
  });
});
