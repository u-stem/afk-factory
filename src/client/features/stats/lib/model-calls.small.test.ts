import { describe, expect, test } from "bun:test";

import { metrics } from "@/client/features/stats/lib/metrics.test-support";
import { modelCallsView } from "@/client/features/stats/lib/model-calls";
import { shareBar } from "@/client/features/stats/lib/share-bar";
import type { Metrics } from "@/shared/api-types";

type ModelCalls = Metrics["modelCalls"];

function view(overrides: Partial<ModelCalls> = {}) {
  return modelCallsView({ ...metrics().modelCalls, ...overrides });
}

function tableOf(overrides: Partial<ModelCalls> = {}) {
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
      ["呼び出し", "失敗", "費用"],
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

  test("adds the models beyond the cap as one last row", () => {
    const { table } = tableOf({
      others: { models: 12, requests: 40, failures: 2, costUsd: 0.5 },
    });

    expect(table.rows.at(-1)).toEqual({
      id: "others",
      label: "そのほか 12 件",
      unrecorded: true,
      bar: shareBar(0.5, 18.4 + 6.25 + 0.5),
      cells: [
        { id: "requests", text: "40" },
        { id: "failures", text: "2" },
        { id: "costUsd", text: "$0.50" },
      ],
    });
  });

  test("writes a dash for the cost of the others without a cost", () => {
    const { table } = tableOf({
      others: { models: 3, requests: 3, failures: 0, costUsd: null },
    });

    expect(table.rows.at(-1)?.cells.at(-1)?.text).toBe("—");
  });

  test("keeps the others apart from a model named others", () => {
    const { table } = tableOf({
      models: [{ model: "others", requests: 1, failures: 0, costUsd: null }],
      others: { models: 3, requests: 3, failures: 0, costUsd: null },
    });
    const ids = table.rows.map((row) => row.id);

    expect(new Set(ids).size).toBe(2);
  });

  test("clips a long name instead of wrapping it", () => {
    expect(tableOf().table.clipLabels).toBe(true);
  });

  test("lists a row for each model in the order given", () => {
    expect(tableOf().table.rows.map((row) => row.label)).toEqual([
      "claude-opus-4-8",
      "claude-sonnet-4-6",
      "claude-haiku-4-5",
      "モデル名なし",
    ]);
  });

  test("writes the counts and the cost of a row", () => {
    expect(tableOf().table.rows[0]?.cells.map((cell) => cell.text)).toEqual([
      "120",
      "3",
      "$18.40",
    ]);
  });

  test("writes a dash for a cost that was not given", () => {
    expect(tableOf().table.rows[2]?.cells.at(-1)?.text).toBe("—");
  });

  test("writes a zero as it is", () => {
    expect(tableOf().table.rows[1]?.cells[1]?.text).toBe("0");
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
      true,
    ]);
  });

  test("gives every row its own id", () => {
    const ids = tableOf().table.rows.map((row) => row.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  test("keeps a row of a model named like the row without a name apart", () => {
    const ids = tableOf({
      models: [
        { model: "unnamed", requests: 1, failures: 0, costUsd: null },
        { model: null, requests: 1, failures: 0, costUsd: null },
      ],
    }).table.rows.map((row) => row.id);

    expect(new Set(ids).size).toBe(2);
  });

  test("says how many launches delivered records", () => {
    expect(tableOf().coverage).toBe("記録が届いた起動 34 / 39");
  });
});

function barsOf(overrides: Partial<ModelCalls> = {}) {
  return tableOf(overrides).table.rows.map((row) => row.bar);
}

const NO_COST = { requests: 1, failures: 0, costUsd: null };

describe("the share bars of modelCallsView", () => {
  test("draws the share of the cost of a model in the costs shown", () => {
    expect(barsOf()[0]).toEqual(shareBar(18.4, 18.4 + 6.25));
  });

  test("draws a row without a cost as a track without fill", () => {
    expect(barsOf()[2]).toEqual(shareBar(0, 18.4 + 6.25));
  });

  test("draws a row with a cost of 0 as a track without fill", () => {
    expect(barsOf()[3]).toEqual(shareBar(0, 18.4 + 6.25));
  });

  test("gives every row a bar", () => {
    expect(barsOf().every((bar) => bar !== undefined)).toBe(true);
  });

  test("counts the row of the others in the total and draws it", () => {
    const others = { models: 12, requests: 40, failures: 2, costUsd: 0.5 };

    expect(barsOf({ others }).at(-1)).toEqual(shareBar(0.5, 18.4 + 6.25 + 0.5));
  });

  test("counts the row of the others in the share of a model", () => {
    const others = { models: 12, requests: 40, failures: 2, costUsd: 0.5 };

    expect(barsOf({ others })[0]).toEqual(shareBar(18.4, 18.4 + 6.25 + 0.5));
  });

  test("draws the others without a cost as a track without fill", () => {
    const others = { models: 3, requests: 3, failures: 0, costUsd: null };

    expect(barsOf({ others }).at(-1)).toEqual(shareBar(0, 18.4 + 6.25));
  });

  test("draws no bar when no row has a cost", () => {
    const models = [
      { model: "a", ...NO_COST },
      { model: null, ...NO_COST },
    ];

    expect(barsOf({ models }).map((bar) => bar?.hasTotal)).toEqual([
      false,
      false,
    ]);
  });

  test("draws no bar when every cost is 0", () => {
    const models = [{ model: "a", requests: 1, failures: 0, costUsd: 0 }];

    expect(barsOf({ models })[0]?.hasTotal).toBe(false);
  });
});

describe("modelCallsView without a row", () => {
  test("says there were no launches", () => {
    expect(view({ launches: 0, launchesWithRecords: 0, models: [] })).toEqual({
      kind: "empty",
      text: "この期間に、起動はありません。",
    });
  });

  test("says no records arrived for the launches", () => {
    expect(view({ launches: 4, launchesWithRecords: 0, models: [] })).toEqual({
      kind: "empty",
      text: "この期間の起動 4 件に、記録は届いていません。",
    });
  });
});
