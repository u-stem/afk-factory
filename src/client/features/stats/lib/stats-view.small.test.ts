import { describe, expect, test } from "bun:test";

import {
  emptyMetrics,
  metrics,
} from "@/client/features/stats/lib/metrics.test-support";
import { NO_VALUE } from "@/client/features/stats/lib/stat-format";
import {
  detailGroups,
  statTiles,
} from "@/client/features/stats/lib/stats-view";

function textOf(value: readonly { readonly text: string }[]): string {
  return value.map((part) => part.text).join("");
}

describe("statTiles", () => {
  test("lists the four headline numbers in order", () => {
    expect(statTiles(metrics()).map((tile) => tile.label)).toEqual([
      "人の手を入れずにマージ",
      "止まった割合",
      "確認待ちの時間の中央値",
      "マージ1件あたりの費用",
    ]);
  });

  test("shows the untouched merges as a percentage with what was counted", () => {
    const [tile] = statTiles(metrics());
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "67%",
      "PR 8 / 12",
    ]);
  });

  test("shows the stopped runs as a percentage when there are enough", () => {
    const tile = statTiles(metrics())[1];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "7%",
      "実行 1 / 14",
    ]);
  });

  test("shows a small base as a count and names only what was counted", () => {
    const tile = statTiles(
      metrics({ stoppedRuns: { numerator: 2, denominator: 3 } }),
    )[1];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "2 / 3",
      "実行",
    ]);
  });

  test("shows the median time in review in hours and minutes", () => {
    const tile = statTiles(metrics())[2];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "1時間30分",
      undefined,
    ]);
  });

  test("shows the cost per merge with the number of merges", () => {
    const tile = statTiles(metrics())[3];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "$2.31",
      "マージ 10 件",
    ]);
  });

  test("shows dashes for a period with nothing in it", () => {
    expect(statTiles(emptyMetrics()).map((tile) => tile.value)).toEqual([
      NO_VALUE,
      NO_VALUE,
      NO_VALUE,
      NO_VALUE,
    ]);
  });

  test("leaves out the line under every dash", () => {
    expect(statTiles(emptyMetrics()).map((tile) => tile.detail)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("detailGroups", () => {
  test("has three groups in order", () => {
    expect(detailGroups(metrics()).map((group) => group.title)).toEqual([
      "PR",
      "マージの後",
      "流れ",
    ]);
  });

  test("lists the counts of pull requests", () => {
    const rows = detailGroups(metrics())[0]?.rows.slice(0, 4);
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["PR の件数", "12"],
      ["マージした", "10"],
      ["人がコミットを足さずにマージ", "75%（9 / 12）"],
      ["閉じた", "2"],
    ]);
  });

  test("lists only the close reasons that were used", () => {
    const rows = detailGroups(metrics())[0]?.rows.slice(4);
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["方針違い", "1"],
      ["まだ選んでいない", "1"],
    ]);
  });

  test("nests the close reasons under the closed count", () => {
    const rows = detailGroups(metrics())[0]?.rows;
    expect(rows?.map((row) => row.nested)).toEqual([
      false,
      false,
      false,
      false,
      true,
      true,
    ]);
  });

  test("leaves out the close reasons when nothing was closed", () => {
    const group = detailGroups(metrics({ closedCount: 0, mergedCount: 12 }))[0];
    expect(group?.rows.length).toBe(4);
  });

  test("writes the ratios of the merges after the merge", () => {
    const rows = detailGroups(metrics())[1]?.rows;
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["マージ後に revert された割合", "10%（1 / 10）"],
      ["マージ後の CI が失敗した割合", "0 / 3"],
      ["後から不具合が見つかった割合", "0%（0 / 10）"],
    ]);
  });

  test("writes the flow numbers", () => {
    const rows = detailGroups(metrics())[2]?.rows;
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["登録から PR までの時間の中央値", "42 分"],
      ["直しの回数の平均", "0.5"],
      ["やり直した回数", "1"],
      ["マージ1件あたりの動いていた時間", "18 分"],
    ]);
  });

  test("writes dashes for numbers that cannot be given", () => {
    const rows = detailGroups(emptyMetrics()).flatMap((group) => group.rows);
    expect(rows.filter((row) => row.value === "—").length).toBe(7);
  });

  test("gives every row its own id", () => {
    const ids = detailGroups(metrics()).flatMap((group) =>
      group.rows.map((row) => row.id),
    );
    expect(new Set(ids).size).toBe(ids.length);
  });
});
