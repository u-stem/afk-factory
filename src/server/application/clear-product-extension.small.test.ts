import { describe, expect, test } from "bun:test";

import { createClearProductExtension } from "@/server/application/clear-product-extension";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import { createStartBlocks } from "@/server/application/start-blocks";
import type { Product } from "@/server/domain/product";

const LINKED: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: new Date("2026-12-01T09:00:00.000Z"),
  updatedAt: new Date("2026-12-01T09:00:00.000Z"),
  repositories: [],
  extension: { fullName: "acme/kit", githubId: "R_kit" },
  workItemCount: 0,
};

function setUp(
  result: ReturnType<ProductRepository["clearExtension"]>,
  product: Product | undefined = LINKED,
) {
  const calls: [string, string][] = [];
  const events: string[] = [];
  const blocks = createStartBlocks();
  blocks.set("item-1", {
    reason: "extension_unavailable",
    githubId: "R_kit",
  });
  const clear = createClearProductExtension({
    repository: {
      findById: () => product,
      clearExtension: (productId, expected) => {
        calls.push([productId, expected]);
        return result;
      },
    },
    blocks,
    onMayStart: () => {
      events.push("may start");
    },
  });
  return { clear, calls, events, blocks };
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

  test("clears the marks of the extension repository it unlinked", () => {
    const { clear, blocks } = setUp("cleared");

    clear("product-a", { githubId: "R_kit" });

    expect(blocks.list()).toEqual([]);
  });

  test("keeps the marks of another extension repository with the same name", () => {
    const { clear, blocks } = setUp("cleared", {
      ...LINKED,
      extension: { fullName: "acme/kit", githubId: "R_recreated" },
    });

    clear("product-a", { githubId: "R_recreated" });

    expect(blocks.list().length).toBe(1);
  });

  test("has the start checked after unlinking", () => {
    const { clear, events } = setUp("cleared");

    clear("product-a", { githubId: "R_kit" });

    expect(events).toEqual(["may start"]);
  });

  test("unlinks without clearing marks when the product had no extension when it was read", () => {
    const { clear, blocks } = setUp("cleared", { ...LINKED, extension: null });

    clear("product-a", { githubId: "R_kit" });

    expect(blocks.list().length).toBe(1);
  });

  test.each(["product_not_found", "changed"] as const)(
    "keeps the marks and does not have the start checked when the storage answers %s",
    (result) => {
      const { clear, blocks, events } = setUp(result);

      clear("product-a", { githubId: "R_kit" });

      expect([blocks.list().length, events]).toEqual([1, []]);
    },
  );
});
