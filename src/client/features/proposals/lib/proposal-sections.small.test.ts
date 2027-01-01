import { describe, expect, test } from "bun:test";

import {
  preventedText,
  proposalListModel,
  severityText,
} from "@/client/features/proposals/lib/proposal-sections";
import type { AuditProposal } from "@/shared/api-types";

const ITEM = {
  id: "item-94",
  number: 94,
  status: "todo",
  finishedAt: null,
} as const;

function proposal(overrides: Partial<AuditProposal> = {}): AuditProposal {
  return {
    number: 3,
    title: "レビューの担当に差分を渡す",
    stage: "レビュー",
    state: "candidate",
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

describe("proposalListModel", () => {
  test("lists the sections in order, and starts with the first two open", () => {
    expect(
      sections(
        proposal({ number: 1, state: "dismissed" }),
        proposal({ number: 2, state: "once" }),
        proposal({ number: 3, state: "linked", workItem: ITEM }),
        proposal({ number: 4, state: "candidate" }),
      ).map(({ label, startsOpen }) => [label, startsOpen]),
    ).toEqual([
      ["タスクの候補", true],
      ["タスクにした", true],
      ["1回だけ", false],
      ["見送った", false],
    ]);
  });

  test("gives a row the path of its page", () => {
    expect(sections(proposal())[0]?.rows[0]?.path).toBe("/proposals/3");
  });

  test("leaves out the sections without a proposal", () => {
    expect(sections(proposal()).map(({ id }) => id)).toEqual(["candidate"]);
  });

  test("puts the proposal with the most audits first", () => {
    expect(
      sections(
        proposal({ number: 1, count: 2 }),
        proposal({ number: 2, count: 3 }),
      )[0]?.rows.map(({ number, count }) => [number, count]),
    ).toEqual([
      [2, 3],
      [1, 2],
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
      { workItem: ITEM, severity: "moderate" },
      "AFK-94 着手待ち",
    ],
    [
      "the audits after the fix before the task",
      { workItem: { ...ITEM, status: "done" }, recurrences: 2 },
      "修正後に2回 · AFK-94 完了",
    ],
  ])("notes %s", (_case, facts, expected) => {
    expect(sections(proposal(facts))[0]?.rows[0]?.note).toBe(expected);
  });

  test.each<[string, Partial<AuditProposal>, boolean]>([
    ["waits for its task", {}, false],
    ["has a task in progress", { state: "linked", workItem: ITEM }, false],
    [
      "was fixed",
      { state: "linked", workItem: { ...ITEM, status: "done" } },
      true,
    ],
    [
      "came again after the fix",
      {
        state: "linked",
        workItem: { ...ITEM, status: "done" },
        recurrences: 1,
      },
      false,
    ],
    [
      "was fixed by a task that is deleted now",
      { state: "linked", workItem: null },
      true,
    ],
    [
      "came again after a fix whose task is deleted now",
      { state: "linked", workItem: null, recurrences: 1 },
      false,
    ],
    ["was let go", { state: "dismissed" }, true],
  ])("draws a proposal that %s with its weight", (_case, facts, quiet) => {
    expect(sections(proposal(facts))[0]?.rows[0]?.quiet).toBe(quiet);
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
