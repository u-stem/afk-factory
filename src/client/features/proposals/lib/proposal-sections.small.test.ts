import { describe, expect, test } from "bun:test";

import {
  defectSectionOf,
  preventedText,
  proposalListModel,
  type ProposalSectionId,
  sectionOf,
  severityText,
} from "@/client/features/proposals/lib/proposal-sections";
import type { AuditDefect, AuditProposal } from "@/shared/api-types";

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

function defect(overrides: Partial<AuditDefect> = {}): AuditDefect {
  return {
    number: 5,
    severity: "moderate",
    treatment: "open",
    title: "続けて保存すると、入力した文が消える",
    at: "2026-12-13T01:00:00.000Z",
    audit: { id: "audit-41", number: 41 },
    pullRequest: "acme/web#7",
    product: { id: "p1", name: "ストア" },
    repository: "acme/web",
    workItem: null,
    ...overrides,
  };
}

function sections(...proposals: readonly AuditProposal[]) {
  return proposalListModel({ proposals, defects: [], enabled: true }).sections;
}

function defectSections(...defects: readonly AuditDefect[]) {
  return proposalListModel({ proposals: [], defects, enabled: true }).sections;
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

describe("defectSectionOf", () => {
  test.each<[string, Partial<AuditDefect>, ReturnType<typeof defectSectionOf>]>(
    [
      ["not decided", {}, "defects"],
      ["made into a task", { treatment: "accepted", workItem: ITEM }, "linked"],
      ["left without its task", { treatment: "accepted" }, "defects"],
      ["let go", { treatment: "dismissed" }, "dismissed"],
    ],
  )("puts a defect that was %s in its section", (_case, facts, expected) => {
    expect(defectSectionOf(defect(facts))).toBe(expected);
  });
});

describe("the rows of the defects", () => {
  test("lead with the product and open their own page", () => {
    expect(defectSections(defect())).toEqual([
      {
        id: "defects",
        folds: false,
        rows: [
          {
            kind: "defect",
            number: 5,
            path: "/proposals/defects/5",
            title: "続けて保存すると、入力した文が消える",
            lead: { product: "ストア" },
            note: undefined,
          },
        ],
      },
    ]);
  });

  test("put the critical ones first, and keep the order of the server", () => {
    expect(
      defectSections(
        defect({ number: 9 }),
        defect({ number: 8 }),
        defect({ number: 7, severity: "critical" }),
      )[0]?.rows.map(({ number }) => number),
    ).toEqual([7, 9, 8]);
  });

  test.each<[string, Partial<AuditDefect>, string]>([
    ["the weight of a critical one", { severity: "critical" }, "重さ 重大"],
    ["the task that it became", { workItem: ITEM }, "AFK-94 着手待ち"],
  ])("note %s", (_case, facts, expected) => {
    expect(defectSections(defect(facts))[0]?.rows[0]?.note).toBe(expected);
  });

  test("have no product when it is gone", () => {
    expect(defectSections(defect({ product: null }))[0]?.rows[0]?.lead).toEqual(
      { product: null },
    );
  });

  test("come before the proposals, also among the decided ones", () => {
    const model = proposalListModel({
      proposals: [proposal(), proposal({ number: 4, treatment: "dismissed" })],
      defects: [defect(), defect({ number: 6, treatment: "dismissed" })],
      enabled: true,
    });

    expect(
      model.sections.map(({ id, rows }) => [id, rows.map(({ kind }) => kind)]),
    ).toEqual([
      ["defects", ["defect"]],
      ["repeated", ["proposal"]],
      ["dismissed", ["defect", "proposal"]],
    ]);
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

  test("leaves out the sections without a proposal", () => {
    expect(sections(proposal()).map(({ id }) => id)).toEqual(["repeated"]);
  });

  test("counts the audits after the fix, and puts the most of them first", () => {
    expect(
      sections(
        proposal({ number: 1, count: 10, workItem: ITEM, recurrences: 1 }),
        proposal({ number: 2, count: 3, workItem: ITEM, recurrences: 2 }),
      )[0]?.rows.map(({ number, lead }) => [number, lead]),
    ).toEqual([
      [2, { count: 2 }],
      [1, { count: 1 }],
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
    expect(proposalListModel({ proposals: [], defects: [], enabled })).toEqual({
      emptyText: text,
      sections: [],
    });
  });

  test("lists what is left after the audit was turned off", () => {
    expect(
      proposalListModel({
        proposals: [proposal()],
        defects: [],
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
