import { describe, expect, test } from "bun:test";

import {
  preventedText,
  proposalListModel,
  type ProposalSectionId,
  sectionOf,
  severityText,
} from "@/client/features/proposals/lib/proposal-sections";
import type { AuditProposal } from "@/shared/api-types";

const ITEM = { id: "item-94", number: 94, status: "todo" } as const;

function proposal(overrides: Partial<AuditProposal> = {}): AuditProposal {
  return {
    number: 3,
    title: "レビューの担当に差分を渡す",
    stage: "レビュー",
    treatment: "open",
    count: 2,
    severity: "minor",
    firstAt: "2026-12-01T01:00:00.000Z",
    lastAt: "2026-12-13T01:00:00.000Z",
    evidence: [],
    workItem: null,
    recurrences: 0,
    ...overrides,
  };
}

function sections(...proposals: readonly AuditProposal[]) {
  return proposalListModel({ proposals, enabled: true }).sections;
}

describe("sectionOf", () => {
  test.each<[string, Partial<AuditProposal>, ProposalSectionId]>([
    ["raised twice", {}, "repeated"],
    ["raised once", { count: 1 }, "once"],
    [
      "raised once and critical",
      { count: 1, severity: "critical" },
      "critical",
    ],
    ["raised again after the fix", { workItem: ITEM, recurrences: 1 }, "again"],
    [
      "critical and raised again after the fix",
      { workItem: ITEM, recurrences: 1, severity: "critical" },
      "critical",
    ],
    ["made into a task", { workItem: ITEM }, "linked"],
    [
      "critical and made into a task",
      { workItem: ITEM, severity: "critical" },
      "linked",
    ],
    ["let go", { treatment: "dismissed" }, "dismissed"],
    [
      "let go after it was made into a task",
      { treatment: "dismissed", workItem: ITEM, recurrences: 2 },
      "dismissed",
    ],
    ["accepted without a task", { treatment: "accepted" }, "repeated"],
  ])("puts a proposal that was %s in its section", (_case, facts, expected) => {
    expect(sectionOf(proposal(facts))).toBe(expected);
  });
});

describe("proposalListModel", () => {
  test("lists the sections in the order of what to decide first", () => {
    expect(
      sections(
        proposal({ number: 1, treatment: "dismissed" }),
        proposal({ number: 2, workItem: ITEM }),
        proposal({ number: 3, count: 1 }),
        proposal({ number: 4 }),
        proposal({ number: 5, workItem: ITEM, recurrences: 1 }),
        proposal({ number: 6, severity: "critical" }),
      ).map(({ id, folds }) => [id, folds]),
    ).toEqual([
      ["critical", false],
      ["again", false],
      ["repeated", false],
      ["once", true],
      ["linked", true],
      ["dismissed", true],
    ]);
  });

  test("gives a row the path of its page", () => {
    expect(sections(proposal())[0]?.rows[0]?.path).toBe("/proposals/3");
  });

  test("leaves out the sections without a proposal", () => {
    expect(sections(proposal()).map(({ id }) => id)).toEqual(["repeated"]);
  });

  test("counts the audits after the fix, and puts the most of them first", () => {
    expect(
      sections(
        proposal({ number: 1, count: 10, workItem: ITEM, recurrences: 1 }),
        proposal({ number: 2, count: 3, workItem: ITEM, recurrences: 2 }),
      )[0]?.rows.map(({ number, count }) => [number, count]),
    ).toEqual([
      [2, 2],
      [1, 1],
    ]);
  });

  test("keeps the order of the server for the same count", () => {
    expect(
      sections(proposal({ number: 8 }), proposal({ number: 2 }))[0]?.rows.map(
        ({ number }) => number,
      ),
    ).toEqual([8, 2]);
  });

  test.each<[string, Partial<AuditProposal>, string | undefined]>([
    ["nothing for the usual weight", {}, undefined],
    ["a weight above the usual", { severity: "moderate" }, "重さ 中"],
    [
      "the task of a proposal that became one",
      { workItem: ITEM },
      "AFK-94 着手待ち",
    ],
    ["nothing more for a critical one", { severity: "critical" }, undefined],
    [
      "the audits after the fix of a critical one",
      { severity: "critical", workItem: ITEM, recurrences: 2 },
      "修正後に2回",
    ],
    [
      "the weight of a critical one that was let go",
      { severity: "critical", treatment: "dismissed" },
      "重さ 重大",
    ],
  ])("notes %s", (_case, facts, expected) => {
    expect(sections(proposal(facts))[0]?.rows[0]?.note).toBe(expected);
  });

  test.each([
    [true, "監査が挙げた提案はありません。"],
    [false, "マージした PR の監査が無効になっています。"],
  ])("says why nothing is listed when the audit is %p", (enabled, text) => {
    expect(proposalListModel({ proposals: [], enabled })).toEqual({
      emptyText: text,
      sections: [],
    });
  });

  test("lists what is left after the audit was turned off", () => {
    expect(
      proposalListModel({
        proposals: [proposal()],
        enabled: false,
      }).emptyText,
    ).toBeUndefined();
  });
});

test("names a weight", () => {
  expect(severityText("critical")).toBe("重さ 重大");
});

test.each([
  ["検証", "検証で防げた"],
  ["該当なし", undefined],
] as const)("says where %s could have stopped the problem", (stage, text) => {
  expect(preventedText(stage)).toBe(text);
});
