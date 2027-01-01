import { describe, expect, test } from "bun:test";

import { AUDIT_PROPOSAL_STATES } from "@/server/domain/audit-proposal-standing";
import {
  AUDIT_OFF_TEXT,
  AUDIT_PROPOSAL_STATE_LABELS,
  AUDIT_SEVERITY_LABELS,
  NO_AUDIT_PROPOSALS_TEXT,
  NO_AUDITS_IN_PERIOD_TEXT,
  noAuditProposalsText,
  recurrencesText,
} from "@/shared/audit-proposal-text";

describe("AUDIT_PROPOSAL_STATE_LABELS", () => {
  test("names every state of the server", () => {
    const named: string[] = Object.keys(AUDIT_PROPOSAL_STATE_LABELS).sort();
    expect(named).toEqual([...AUDIT_PROPOSAL_STATES].sort());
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
      "この期間に、監査が挙げた提案はありません。",
    );
  });
});

describe("the sentences of an empty result", () => {
  test("says that the audit setting is off", () => {
    expect(AUDIT_OFF_TEXT).toBe("マージした PR の監査が無効になっています。");
  });

  test("says that the period has no audit", () => {
    expect(NO_AUDITS_IN_PERIOD_TEXT).toBe("この期間に、監査はありません。");
  });

  test("says that no proposal was raised without naming a period", () => {
    expect(NO_AUDIT_PROPOSALS_TEXT).toBe("監査が挙げた提案はありません。");
  });
});

describe("recurrencesText", () => {
  test("says how often the proposal came after the item was done", () => {
    expect(recurrencesText(4)).toBe("修正後に4回");
  });
});
