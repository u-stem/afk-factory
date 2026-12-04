import { describe, expect, test } from "bun:test";

import { createLastGoodLoader } from "@/client/lib/last-good-loader";

const BLOG = { id: "0190-blog", name: "ブログ" };

// 渡した順に結果を返す読み方。`undefined` の番では、読めずに投げる。
function readsInTurn(results: readonly (typeof BLOG | undefined)[]) {
  let turn = 0;
  return async () => {
    const result = results[turn];
    turn += 1;
    if (result === undefined) throw new Error("Failed to load: 500");
    return result;
  };
}

describe("createLastGoodLoader", () => {
  test("returns the value it read", async () => {
    const load = createLastGoodLoader(readsInTurn([BLOG]));

    const value = await load();

    expect(value).toBe(BLOG);
  });

  test("keeps the last value when a later read fails", async () => {
    const load = createLastGoodLoader(readsInTurn([BLOG, undefined]));
    await load();

    const value = await load();

    expect(value).toBe(BLOG);
  });

  test("returns null when nothing has been read yet", async () => {
    const load = createLastGoodLoader(readsInTurn([undefined]));

    const value = await load();

    expect(value).toBeNull();
  });
});
