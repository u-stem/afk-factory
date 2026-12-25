import { describe, expect, test } from "bun:test";

import { type CallTotal, costBreakdownOf } from "@/server/domain/run-cost";
import { costBreakdownRows } from "@/shared/run-cost-text";

// 費用も effort もない組を落とす決まりは、サーバーと `shared` の2か所にある。
// 同じ記録を、1つの名前の起動(サーバーが足す)と、表示名が同じ2つの名前の起動(`shared` が足す)に分けて渡し、行が同じになることを確かめる。

function total(
  model: string | null,
  effort: string | null,
  costMicros: number | null,
): CallTotal {
  return { model, effort, requests: 1, failures: 0, costMicros };
}

function rowsOf(
  second: "implementing" | "verifying",
  records: readonly [readonly CallTotal[], readonly CallTotal[]],
) {
  const breakdown = costBreakdownOf(
    [
      { label: "implementing", callTotals: records[0] },
      { label: second, callTotals: records[1] },
    ],
    { costUsd: 0, running: false },
  );
  // レビューの項目では、実装と検証の表示名が、どちらも「レビュー」である。
  return breakdown === null ? null : costBreakdownRows(breakdown, "review");
}

describe("the rule that drops a pair without a cost and an effort", () => {
  test.each<[string, CallTotal, CallTotal]>([
    [
      "the same model has an effort",
      total("a", null, null),
      total("a", "high", 1_000_000),
    ],
    [
      "the same model has an effort but no cost",
      total("a", null, null),
      total("a", "high", null),
    ],
    [
      "another model has an effort",
      total("a", null, null),
      total("b", "high", 1_000_000),
    ],
    [
      "the pair has a cost",
      total("a", null, 2_000_000),
      total("a", "high", 1_000_000),
    ],
    [
      "no pair has an effort",
      total("a", null, null),
      total("a", null, 1_000_000),
    ],
    [
      "a call without a model has an effort",
      total(null, null, null),
      total(null, "high", 1_000_000),
    ],
  ])(
    "is the same on the server and on the screen when %s",
    (_case, first, second) => {
      expect(rowsOf("verifying", [[first], [second]])).toEqual(
        rowsOf("implementing", [[first], [second]]),
      );
    },
  );
});
