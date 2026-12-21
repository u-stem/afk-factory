import { describe, expect, test } from "bun:test";

import { createSetProductRunLimits } from "@/server/application/set-product-run-limits";
import type { ProductRunLimits } from "@/server/domain/product-run-limits";

function setUp(result: "set" | "not_found" = "set") {
  const writes: [string, Partial<ProductRunLimits>][] = [];
  const setLimits = createSetProductRunLimits({
    repository: {
      setRunLimits: (id, changes) => {
        writes.push([id, changes]);
        return result;
      },
    },
  });
  return { setLimits, writes };
}

describe("createSetProductRunLimits", () => {
  test("writes the sent fields", () => {
    const { setLimits, writes } = setUp();

    const result = setLimits("product-1", {
      timeLimitMinutes: 30,
      budgetUsd: null,
    });

    expect([result, writes]).toEqual([
      { ok: true },
      [["product-1", { timeLimitMinutes: 30, budgetUsd: null }]],
    ]);
  });

  test("writes nothing when a value breaks the rules", () => {
    const { setLimits, writes } = setUp();

    const result = setLimits("product-1", {
      timeLimitMinutes: 30,
      budgetUsd: "5",
    });

    expect([result, writes]).toEqual([
      {
        ok: false,
        reason: "invalid",
        errors: [{ field: "budgetUsd", code: "invalid_value" }],
      },
      [],
    ]);
  });

  test("answers not_found when the product is missing", () => {
    const { setLimits } = setUp("not_found");

    expect(setLimits("product-1", { budgetUsd: 5 })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});
