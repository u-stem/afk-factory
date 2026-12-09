import { describe, expect, test } from "bun:test";

import { createClearProductExtension } from "@/server/application/clear-product-extension";
import type { ProductRepository } from "@/server/application/ports/product-repository";

function setUp(result: ReturnType<ProductRepository["clearExtension"]>) {
  const calls: [string, string][] = [];
  const clear = createClearProductExtension({
    repository: {
      clearExtension: (productId, expected) => {
        calls.push([productId, expected]);
        return result;
      },
    },
  });
  return { clear, calls };
}

describe("createClearProductExtension", () => {
  test("passes the product and the expected id to the storage", () => {
    const { clear, calls } = setUp("cleared");

    clear("product-a", { githubId: "R_kit" });

    expect(calls).toEqual([["product-a", "R_kit"]]);
  });

  test("succeeds when the storage cleared it", () => {
    const { clear } = setUp("cleared");

    expect(clear("product-a", { githubId: "R_kit" })).toEqual({ ok: true });
  });

  test("answers not found when the product is gone", () => {
    const { clear } = setUp("product_not_found");

    expect(clear("product-a", { githubId: "R_kit" })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("answers changed when another repository is linked or none", () => {
    const { clear } = setUp("changed");

    expect(clear("product-a", { githubId: "R_kit" })).toEqual({
      ok: false,
      reason: "changed",
    });
  });
});
