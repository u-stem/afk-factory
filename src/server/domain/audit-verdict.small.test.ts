import { describe, expect, test } from "bun:test";

import {
  AUDIT_SEVERITY_MARKS,
  AUDIT_VERDICT_CLEAN,
  AUDIT_VERDICT_FOUND,
  isCleanAudit,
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

function finding(title: string, body: string) {
  return { title, body, references: [] };
}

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
});

describe("isCleanAudit", () => {
  test("accepts a report that starts with the clean conclusion and has no finding", () => {
    expect(isCleanAudit(CLEAN)).toBe(true);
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
    ["a word before the clean one", "ほぼ問題なし。ただし1件ある"],
    ["a denial that follows the word", "問題なしとは言えません"],
    ["an empty conclusion", ""],
  ])("refuses %s", (_case, conclusion) => {
    expect(isCleanAudit({ ...CLEAN, conclusion })).toBe(false);
  });

  test.each(AUDIT_SEVERITY_MARKS)(
    "refuses a finding whose heading has the mark %s",
    (mark) => {
      const report = {
        ...CLEAN,
        findings: [finding(`${mark} A boundary is not checked`, "body")],
      };

      expect(isCleanAudit(report)).toBe(false);
    },
  );

  test("refuses a finding whose heading has the mark after other words", () => {
    const report = {
      ...CLEAN,
      findings: [finding("Note 【軽微】 a typo", "body")],
    };

    expect(isCleanAudit(report)).toBe(false);
  });

  test("refuses a finding whose body has the line of the stage", () => {
    const report = {
      ...CLEAN,
      findings: [finding("A note", "防げた段: レビュー\n直す所: 両方")],
    };

    expect(isCleanAudit(report)).toBe(false);
  });

  test("accepts a finding that is a plain note without a mark or a stage line", () => {
    const report = {
      ...CLEAN,
      findings: [finding("The tests were read", "The tests cover the change.")],
    };

    expect(isCleanAudit(report)).toBe(true);
  });

  test("refuses a report that has no form", () => {
    expect(isCleanAudit({ ...CLEAN, unstructured: true })).toBe(false);
  });

  test("refuses a report that lost a part to the limits", () => {
    expect(isCleanAudit({ ...CLEAN, truncated: true })).toBe(false);
  });
});
