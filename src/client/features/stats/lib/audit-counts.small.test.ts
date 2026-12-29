import { describe, expect, test } from "bun:test";

import {
  auditCountGroup,
  auditCountsEmptyText,
  auditCountsModel,
} from "@/client/features/stats/lib/audit-counts";
import type { AuditProposals } from "@/shared/api-types";

function audits(
  overrides: Partial<AuditProposals["audits"]> = {},
): AuditProposals["audits"] {
  return { total: 5, clean: 2, found: 3, unreadable: 0, ...overrides };
}

describe("auditCountGroup", () => {
  test("names the group by what it counts", () => {
    expect(auditCountGroup(audits()).title).toBe("監査の数");
  });

  test("lists the whole, the clean and the found audits", () => {
    expect(
      auditCountGroup(audits()).rows.map((row) => [row.label, row.value]),
    ).toEqual([
      ["全体", "5"],
      ["問題なし", "2"],
      ["指摘あり", "3"],
    ]);
  });

  test("adds the findings that could not be read when there are some", () => {
    expect(auditCountGroup(audits({ unreadable: 2 })).rows.at(-1)).toEqual({
      id: "unreadable",
      label: "読めなかった指摘",
      value: "2",
    });
  });

  test("leaves them out when there is none", () => {
    expect(auditCountGroup(audits()).rows.map((row) => row.id)).toEqual([
      "total",
      "clean",
      "found",
    ]);
  });
});

describe("auditCountsEmptyText", () => {
  test("says that the setting is off when nothing was audited", () => {
    expect(auditCountsEmptyText({ enabled: false, auditTotal: 0 })).toBe(
      "マージした PR の監査が切になっています。",
    );
  });

  test("says that the period has no audit when the setting is on", () => {
    expect(auditCountsEmptyText({ enabled: true, auditTotal: 0 })).toBe(
      "この期間に、監査はありません。",
    );
  });

  test("says nothing when the period has audits", () => {
    expect(
      auditCountsEmptyText({ enabled: true, auditTotal: 3 }),
    ).toBeUndefined();
  });

  test("does not blame the setting when an earlier audit ran in the period", () => {
    expect(
      auditCountsEmptyText({ enabled: false, auditTotal: 3 }),
    ).toBeUndefined();
  });
});

describe("auditCountsModel", () => {
  test("puts the counts of the audits", () => {
    expect(
      auditCountsModel({ audits: audits(), enabled: true }).counts,
    ).toEqual(auditCountGroup(audits()));
  });

  test("has no empty text while the period has audits", () => {
    expect(
      auditCountsModel({ audits: audits(), enabled: true }).emptyText,
    ).toBeUndefined();
  });

  test("has the empty text when the period has no audit", () => {
    expect(
      auditCountsModel({ audits: audits({ total: 0 }), enabled: true })
        .emptyText,
    ).toBe("この期間に、監査はありません。");
  });
});
