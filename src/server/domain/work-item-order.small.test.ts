import { describe, expect, test } from "bun:test";

import {
  type MovePlan,
  type OrderedRow,
  planMove,
} from "@/server/domain/work-item-order";

// "(x)" は消した行。並び順は、書いた順に 0 から振る。
function rowsOf(...labels: string[]): OrderedRow[] {
  return labels.map((label, position) => ({
    id: label.replace(/[()]/g, ""),
    position,
    deleted: label.startsWith("("),
  }));
}

// 振り直した後の順を、rowsOf と同じ書き方で返す。
function orderAfter(rows: readonly OrderedRow[], plan: MovePlan): string[] {
  if (!plan.ok) throw new Error(`Move failed: ${plan.reason}`);
  const changed = new Map(
    plan.changes.map((change) => [change.id, change.position]),
  );
  return rows
    .map((row) => ({ row, position: changed.get(row.id) ?? row.position }))
    .sort((a, b) => a.position - b.position)
    .map(({ row }) => (row.deleted ? `(${row.id})` : row.id));
}

// 消した行ごとに、すぐ上の生きている行(なければ null)を返す。
function anchorsOf(order: readonly string[]): Record<string, string | null> {
  const anchors: Record<string, string | null> = {};
  let alive: string | null = null;
  for (const label of order) {
    if (label.startsWith("(")) anchors[label] = alive;
    else alive = label;
  }
  return anchors;
}

describe("planMove", () => {
  test.each([
    ["to the top", ["a", "b", "c"], "c", null, ["c", "a", "b"]],
    ["to the bottom", ["a", "b", "c"], "a", "c", ["b", "c", "a"]],
    ["between two items", ["a", "b", "c", "d"], "d", "a", ["a", "d", "b", "c"]],
    [
      "together with the deleted rows below it",
      ["a", "(x)", "b", "c"],
      "a",
      "c",
      ["b", "c", "a", "(x)"],
    ],
    [
      "after the deleted rows of the anchor",
      ["a", "(x)", "b", "c"],
      "c",
      "a",
      ["a", "(x)", "c", "b"],
    ],
    [
      "to the top, below the leading deleted rows",
      ["(x)", "a", "b"],
      "b",
      null,
      ["(x)", "b", "a"],
    ],
  ] as const)("moves an item %s", (_name, labels, id, afterId, expected) => {
    const rows = rowsOf(...labels);

    const plan = planMove(rows, id, afterId);

    expect(orderAfter(rows, plan)).toEqual([...expected]);
  });

  test.each([
    ["a", "c"],
    ["c", "a"],
    ["c", null],
  ] as const)(
    "keeps the anchor of every deleted row when moving %s after %p",
    (id, afterId) => {
      const labels = ["(w)", "a", "(x)", "b", "(y)", "c", "(z)"];
      const rows = rowsOf(...labels);

      const plan = planMove(rows, id, afterId);

      expect(anchorsOf(orderAfter(rows, plan))).toEqual(anchorsOf(labels));
    },
  );

  test("changes no row when the item is already there", () => {
    const rows = rowsOf("a", "(x)", "b");

    const plan = planMove(rows, "b", "a");

    expect(plan).toEqual({ ok: true, changes: [] });
  });

  test("renumbers the positions from zero", () => {
    const rows: OrderedRow[] = [
      { id: "a", position: 3, deleted: false },
      { id: "b", position: 7, deleted: false },
      { id: "c", position: 7, deleted: false },
    ];

    const plan = planMove(rows, "c", null);

    expect(plan).toEqual({
      ok: true,
      changes: [
        { id: "c", position: 0 },
        { id: "a", position: 1 },
        { id: "b", position: 2 },
      ],
    });
  });

  test("leaves out the rows whose position does not change", () => {
    const rows = rowsOf("a", "b", "c", "d");

    const plan = planMove(rows, "c", "a");

    expect(plan).toEqual({
      ok: true,
      changes: [
        { id: "c", position: 1 },
        { id: "b", position: 2 },
      ],
    });
  });

  test.each([
    ["a missing item", "z"],
    ["a deleted item", "x"],
  ])("returns not_found for %s", (_name, id) => {
    const rows = rowsOf("a", "(x)", "b");

    const plan = planMove(rows, id, "a");

    expect(plan).toEqual({ ok: false, reason: "not_found" });
  });

  test.each([
    ["a missing item", "z"],
    ["a deleted item", "x"],
    ["the item itself", "b"],
  ])("returns anchor_not_found when the anchor is %s", (_name, afterId) => {
    const rows = rowsOf("a", "(x)", "b");

    const plan = planMove(rows, "b", afterId);

    expect(plan).toEqual({ ok: false, reason: "anchor_not_found" });
  });

  test("prefers not_found when both items are missing", () => {
    const rows = rowsOf("a", "b");

    const plan = planMove(rows, "z", "y");

    expect(plan).toEqual({ ok: false, reason: "not_found" });
  });

  test("returns not_found when the deleted row heading the list is moved", () => {
    const rows = rowsOf("(x)", "a");

    const plan = planMove(rows, "x", "a");

    expect(plan).toEqual({ ok: false, reason: "not_found" });
  });

  test("returns anchor_not_found when the anchor is the deleted row heading the list", () => {
    const rows = rowsOf("(x)", "a");

    const plan = planMove(rows, "a", "x");

    expect(plan).toEqual({ ok: false, reason: "anchor_not_found" });
  });

  test("changes no row when the only row moves to the top", () => {
    const rows = rowsOf("a");

    const plan = planMove(rows, "a", null);

    expect(plan).toEqual({ ok: true, changes: [] });
  });
});
