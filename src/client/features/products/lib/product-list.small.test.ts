import { describe, expect, test } from "bun:test";

import {
  loadedItems,
  toProductList,
} from "@/client/features/products/lib/product-list";

const BLOG = { id: "0190-blog", name: "ブログ" };

describe("toProductList", () => {
  test("returns the items as a loaded list", () => {
    expect(toProductList([BLOG])).toEqual({ status: "loaded", items: [BLOG] });
  });

  test("reports a failure when nothing has been read yet", () => {
    expect(toProductList(null)).toEqual({ status: "failed" });
  });
});

describe("loadedItems", () => {
  test("returns the loaded items as they are", () => {
    const items = [BLOG];

    expect(loadedItems({ status: "loaded", items })).toBe(items);
  });

  test("returns the same empty list while nothing has loaded", () => {
    expect(loadedItems({ status: "failed" })).toBe(
      loadedItems({ status: "failed" }),
    );
  });

  test("returns no items while nothing has loaded", () => {
    expect(loadedItems({ status: "failed" })).toEqual([]);
  });
});
