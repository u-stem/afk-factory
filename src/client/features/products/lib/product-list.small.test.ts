import { describe, expect, test } from "bun:test";

import { createProductListLoader } from "@/client/features/products/lib/product-list";

const BLOG = { id: "0190-blog", name: "ブログ" };

// 渡した順に結果を返す読み方。`undefined` の番では、読めずに投げる。
function readsInTurn(
  results: readonly (readonly (typeof BLOG)[] | undefined)[],
) {
  let turn = 0;
  return async () => {
    const result = results[turn];
    turn += 1;
    if (result === undefined) throw new Error("Failed to load products: 500");
    return result;
  };
}

describe("createProductListLoader", () => {
  test("returns the list it read", async () => {
    const load = createProductListLoader(readsInTurn([[BLOG]]));

    const list = await load();

    expect(list).toEqual({ status: "loaded", items: [BLOG] });
  });

  test("keeps the last list when a later read fails", async () => {
    const load = createProductListLoader(readsInTurn([[BLOG], undefined]));
    await load();

    const list = await load();

    expect(list).toEqual({ status: "loaded", items: [BLOG] });
  });

  test("reports a failure when no list has been read yet", async () => {
    const load = createProductListLoader(readsInTurn([undefined]));

    const list = await load();

    expect(list).toEqual({ status: "failed" });
  });
});
