import { describe, expect, test } from "bun:test";

import { rowBelowOrder } from "@/client/features/products/lib/row-below";

describe("rowBelowOrder", () => {
  test.each([
    // 1行の小さな文だけなら、リポジトリの準備、CI の順に置く。使えない理由がなければ、その表示は最後に置く。
    ["drafting", "unchecked", false, ["preparation", "ci", "blocker"]],
    ["verify_queued", "accepted", false, ["preparation", "ci", "blocker"]],
    ["config_missing", "held", false, ["preparation", "ci", "blocker"]],
    ["no_draft", "safe", false, ["preparation", "ci", "blocker"]],
    // 帯は、1行の小さな文より下に置く。
    [null, "needs_decision", false, ["preparation", "blocker", "ci"]],
    ["awaiting_approval", "unchecked", false, ["ci", "blocker", "preparation"]],
    ["awaiting_approval", "accepted", false, ["ci", "blocker", "preparation"]],
    ["awaiting_approval", "safe", false, ["ci", "blocker", "preparation"]],
    // 帯が2つなら、リポジトリの準備を上に、CI を下に置く。
    [
      "awaiting_approval",
      "needs_decision",
      false,
      ["blocker", "preparation", "ci"],
    ],
    // 使えない理由は、帯なので、1行の小さな文より下に置く。帯の中では、いちばん上に置く。
    ["drafting", "unchecked", true, ["preparation", "ci", "blocker"]],
    ["awaiting_approval", "unchecked", true, ["ci", "blocker", "preparation"]],
    [
      "awaiting_approval",
      "needs_decision",
      true,
      ["blocker", "preparation", "ci"],
    ],
    [null, "needs_decision", true, ["preparation", "blocker", "ci"]],
  ] as const)(
    "puts the small lines above the bands (%s, %s, blocker %s)",
    (preparation, ci, blocker, order) => {
      expect(rowBelowOrder(preparation, ci, blocker)).toEqual(order);
    },
  );
});
