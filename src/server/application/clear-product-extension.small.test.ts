import { describe, expect, test } from "bun:test";

import { createClearProductExtension } from "@/server/application/clear-product-extension";

describe("createClearProductExtension", () => {
  test("clears the extension repository of the product", () => {
    const cleared: string[] = [];
    const clear = createClearProductExtension({
      repository: {
        clearExtension: (productId) => {
          cleared.push(productId);
          return true;
        },
      },
    });

    clear("product-a");

    expect(cleared).toEqual(["product-a"]);
  });

  test("succeeds when the product is alive", () => {
    const clear = createClearProductExtension({
      repository: { clearExtension: () => true },
    });

    expect(clear("product-a")).toEqual({ ok: true });
  });

  test("answers not found when the product is gone", () => {
    const clear = createClearProductExtension({
      repository: { clearExtension: () => false },
    });

    expect(clear("product-a")).toEqual({ ok: false, reason: "not_found" });
  });
});
