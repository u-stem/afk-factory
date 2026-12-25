import { describe, expect, test } from "bun:test";

import { metrics } from "@/client/features/stats/lib/metrics.test-support";
import { modelCallsView } from "@/client/features/stats/lib/model-calls";
import { shareBar } from "@/client/features/stats/lib/share-bar";
import type { Metrics } from "@/shared/api-types";

type ModelCalls = Metrics["modelCalls"];

type Overrides = Partial<
  Pick<ModelCalls, "launches" | "launchesWithRecords"> & ModelCalls["byEffort"]
>;

function view({ rows, others = null, ...counts }: Overrides = {}) {
  const base = metrics().modelCalls;
  return modelCallsView({
    ...base,
    ...counts,
    byEffort: { rows: rows ?? base.byEffort.rows, others },
  });
}

function tableOf(overrides: Overrides = {}) {
  const result = view(overrides);
  if (result.kind !== "table") throw new Error("expected a table");
  return result;
}

describe("modelCallsView with records", () => {
  test("is a table", () => {
    expect(view().kind).toBe("table");
  });

  test("names the table and its columns", () => {
    const { table } = tableOf();

    expect([table.title, table.columns.map((column) => column.label)]).toEqual([
      "モデルごとの呼び出し",
      ["effort", "呼び出し", "失敗", "費用"],
    ]);
  });

  test("names the label column for the screen reader", () => {
    expect(tableOf().table.rowHeader).toBe("モデル");
  });

  test("gives the label column the width for model names", () => {
    expect(tableOf().table.labelWidth).toBe("model");
  });

  test("adds no row of others when nothing was folded", () => {
    expect(tableOf().table.rows.map((row) => row.id)).not.toContain("others");
  });

  test("adds the pairs beyond the cap as one last row", () => {
    const { table } = tableOf({
      others: { groups: 12, requests: 40, failures: 2, costUsd: 0.5 },
    });

    expect(table.rows.at(-1)).toEqual({
      id: "others",
      label: "そのほか12件",
      unrecorded: true,
      bar: shareBar(0.5, 12.5 + 6.25 + 4.1 + 1.8 + 0.5),
      cells: [
        { id: "effort", text: "—" },
        { id: "requests", text: "40" },
        { id: "failures", text: "2" },
        { id: "costUsd", text: "$0.50" },
      ],
    });
  });

  test("writes a dash for the cost of the others without a cost", () => {
    const { table } = tableOf({
      others: { groups: 3, requests: 3, failures: 0, costUsd: null },
    });

    expect(table.rows.at(-1)?.cells.at(-1)?.text).toBe("—");
  });

  test("keeps the others apart from a model named others", () => {
    const { table } = tableOf({
      rows: [
        {
          model: "others",
          effort: null,
          requests: 1,
          failures: 0,
          costUsd: null,
        },
      ],
      others: { groups: 3, requests: 3, failures: 0, costUsd: null },
    });
    const ids = table.rows.map((row) => row.id);

    expect(new Set(ids).size).toBe(2);
  });

  test("clips a long name instead of wrapping it", () => {
    expect(tableOf().table.clipLabels).toBe(true);
  });

  test("lists a row for each pair of a model and an effort in the order given", () => {
    expect(
      tableOf().table.rows.map((row) => [row.label, row.cells[0]?.text]),
    ).toEqual([
      ["claude-opus-4-8", "high"],
      ["claude-sonnet-4-6", "medium"],
      ["claude-opus-4-8", "medium"],
      ["claude-opus-4-8", "記録なし"],
      ["claude-haiku-4-5", "記録なし"],
      ["モデル名なし", "記録なし"],
    ]);
  });

  test("mutes only the effort that was not recorded", () => {
    expect(tableOf().table.rows.map((row) => row.cells[0]?.muted)).toEqual([
      undefined,
      undefined,
      undefined,
      true,
      true,
      true,
    ]);
  });

  test("clips an effort, whose length the sender decides", () => {
    expect(tableOf().table.rows[0]?.cells[0]?.clip).toBe(true);
  });

  test("writes the counts and the cost of a row", () => {
    expect(tableOf().table.rows[0]?.cells.map((cell) => cell.text)).toEqual([
      "high",
      "80",
      "2",
      "$12.50",
    ]);
  });

  test("writes a dash for a cost that was not given", () => {
    expect(tableOf().table.rows[4]?.cells.at(-1)?.text).toBe("—");
  });

  test("writes a zero as it is", () => {
    expect(tableOf().table.rows[1]?.cells[2]?.text).toBe("0");
  });

  test("gives each cell the id of its column", () => {
    expect(tableOf().table.rows[0]?.cells.map((cell) => cell.id)).toEqual(
      tableOf().table.columns.map((column) => column.id),
    );
  });

  test("marks only the row without a model name as unrecorded", () => {
    expect(tableOf().table.rows.map((row) => row.unrecorded)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  test("gives every row its own id", () => {
    const ids = tableOf().table.rows.map((row) => row.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  test("keeps a row of a model named like the row without a name apart", () => {
    const ids = tableOf({
      rows: [
        {
          model: "unnamed",
          effort: null,
          requests: 1,
          failures: 0,
          costUsd: null,
        },
        { model: null, effort: null, requests: 1, failures: 0, costUsd: null },
      ],
    }).table.rows.map((row) => row.id);

    expect(new Set(ids).size).toBe(2);
  });

  test("says how many launches delivered records", () => {
    expect(tableOf().coverage).toBe("記録が届いた起動 34 / 39");
  });
});

function barsOf(overrides: Overrides = {}) {
  return tableOf(overrides).table.rows.map((row) => row.bar);
}

const NO_COST = { requests: 1, failures: 0, costUsd: null };

describe("the share bars of modelCallsView", () => {
  test("draws the share of the cost of a model in the costs shown", () => {
    expect(barsOf()[0]).toEqual(shareBar(12.5, 12.5 + 6.25 + 4.1 + 1.8));
  });

  test("draws a row without a cost as a track without fill", () => {
    expect(barsOf()[4]).toEqual(shareBar(0, 12.5 + 6.25 + 4.1 + 1.8));
  });

  test("draws a row with a cost of 0 as a track without fill", () => {
    expect(barsOf()[5]).toEqual(shareBar(0, 12.5 + 6.25 + 4.1 + 1.8));
  });

  test("gives every row a bar", () => {
    expect(barsOf().every((bar) => bar !== undefined)).toBe(true);
  });

  test("counts the row of the others in the total and draws it", () => {
    const others = { groups: 12, requests: 40, failures: 2, costUsd: 0.5 };

    expect(barsOf({ others }).at(-1)).toEqual(
      shareBar(0.5, 12.5 + 6.25 + 4.1 + 1.8 + 0.5),
    );
  });

  test("counts the row of the others in the share of a model", () => {
    const others = { groups: 12, requests: 40, failures: 2, costUsd: 0.5 };

    expect(barsOf({ others })[0]).toEqual(
      shareBar(12.5, 12.5 + 6.25 + 4.1 + 1.8 + 0.5),
    );
  });

  test("draws the others without a cost as a track without fill", () => {
    const others = { groups: 3, requests: 3, failures: 0, costUsd: null };

    expect(barsOf({ others }).at(-1)).toEqual(
      shareBar(0, 12.5 + 6.25 + 4.1 + 1.8),
    );
  });

  test("draws only the track when no row has a cost", () => {
    const rows = [
      { model: "a", effort: null, ...NO_COST },
      { model: null, effort: null, ...NO_COST },
    ];

    expect(barsOf({ rows }).map((bar) => bar?.percent)).toEqual([0, 0]);
  });

  test("draws only the track when every cost is 0", () => {
    const rows = [
      { model: "a", effort: null, requests: 1, failures: 0, costUsd: 0 },
    ];

    expect(barsOf({ rows })[0]).toEqual(shareBar(0, 0));
  });
});

describe("modelCallsView without a row", () => {
  test("says there were no launches", () => {
    expect(view({ launches: 0, launchesWithRecords: 0, rows: [] })).toEqual({
      kind: "empty",
      text: "この期間に、起動はありません。",
    });
  });

  test("says no records arrived for the launches", () => {
    expect(view({ launches: 4, launchesWithRecords: 0, rows: [] })).toEqual({
      kind: "empty",
      text: "この期間の起動4件に、記録は届いていません。",
    });
  });
});
