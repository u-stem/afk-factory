import { describe, expect, test } from "bun:test";

import { AUDIT_PROPOSAL_TREATMENTS } from "@/server/domain/audit-proposal";
import {
  AUDIT_SEVERITY_LABELS,
  AUDIT_TREATMENT_LABELS,
  AUDIT_TREATMENTS,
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
