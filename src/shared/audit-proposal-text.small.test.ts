import { describe, expect, test } from "bun:test";

import { AUDIT_PROPOSAL_TREATMENTS } from "@/server/domain/audit-proposal";
import {
  AUDIT_OFF_TEXT,
  AUDIT_RECURRED_TEXT,
  AUDIT_SEVERITY_LABELS,
  AUDIT_TREATMENT_LABELS,
  AUDIT_TREATMENTS,
  NO_AUDIT_PROPOSALS_TEXT,
  NO_AUDITS_IN_PERIOD_TEXT,
  noAuditProposalsText,
} from "@/shared/audit-proposal-text";

describe("AUDIT_TREATMENTS", () => {
  test("lists every treatment that has a label, once", () => {
    const treatments: string[] = [...AUDIT_TREATMENTS].sort();
    expect(treatments).toEqual(Object.keys(AUDIT_TREATMENT_LABELS).sort());
  });

  test("lists the treatments in the order of the server", () => {
    expect(AUDIT_TREATMENTS).toEqual([...AUDIT_PROPOSAL_TREATMENTS]);
  });

  test("starts with the treatment that has not been decided", () => {
    expect(AUDIT_TREATMENTS[0]).toBe("open");
  });
});

describe("AUDIT_SEVERITY_LABELS", () => {
  test("names the weights with the words of the mark of a finding", () => {
    expect(AUDIT_SEVERITY_LABELS).toEqual({
      critical: "重大",
      moderate: "中",
      minor: "軽微",
    });
  });
});

describe("noAuditProposalsText", () => {
  test("names the period without an audit", () => {
    expect(noAuditProposalsText(0)).toBe("この期間に、監査はありません。");
  });

  test("names the period whose audits raised no proposal", () => {
    expect(noAuditProposalsText(2)).toBe(
      "この期間に、監査が挙げた改善の案はありません。",
    );
  });
});

describe("the sentences of an empty result", () => {
  test("says that the audit setting is off", () => {
    expect(AUDIT_OFF_TEXT).toBe("マージした PR の監査が切になっています。");
  });

  test("says that the period has no audit", () => {
    expect(NO_AUDITS_IN_PERIOD_TEXT).toBe("この期間に、監査はありません。");
  });

  test("says that no proposal was raised without naming a period", () => {
    expect(NO_AUDIT_PROPOSALS_TEXT).toBe("監査が挙げた改善の案はありません。");
  });
});

describe("AUDIT_RECURRED_TEXT", () => {
  test("says that the proposal came again after the item was done", () => {
    expect(AUDIT_RECURRED_TEXT).toBe("完了後に再発");
  });
});
