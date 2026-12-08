import { describe, expect, test } from "bun:test";

import { rowBelowOrder } from "@/client/features/products/lib/row-below";

describe("rowBelowOrder", () => {
  test.each([
    // 1行の小さな文だけなら、設定のファイルがないこと、CI の順に置く。使えない理由がなければ、その表示は最後に置く。
    ["unchecked", false, ["config", "ci", "blocker"]],
    ["accepted", false, ["config", "ci", "blocker"]],
    ["held", false, ["config", "ci", "blocker"]],
    ["safe", false, ["config", "ci", "blocker"]],
    // 帯は、1行の小さな文より下に置く。
    ["needs_decision", false, ["config", "blocker", "ci"]],
    // 使えない理由は、帯なので、1行の小さな文より下に置く。帯の中では、いちばん上に置く。
    ["unchecked", true, ["config", "ci", "blocker"]],
    ["needs_decision", true, ["config", "blocker", "ci"]],
  ] as const)(
    "puts the small lines above the bands (%s, blocker %s)",
    (ci, blocker, order) => {
      expect(rowBelowOrder(ci, blocker)).toEqual(order);
    },
  );
});
