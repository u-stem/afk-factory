import { describe, expect, test } from "bun:test";

import {
  type ProductAttribute,
  productAttribute,
} from "@/client/features/work-items/lib/work-item-product";

const BLOG = { id: "product-blog", name: "ブログ" };

describe("productAttribute", () => {
  test.each<
    [string, string | null, readonly (typeof BLOG)[], ProductAttribute]
  >([
    ["no alive product", null, [], { kind: "hidden" }],
    ["undecided", null, [BLOG], { kind: "unassigned" }],
    ["alive product", BLOG.id, [BLOG], { kind: "product", product: BLOG }],
    ["product missing from the list", "product-x", [BLOG], { kind: "hidden" }],
  ])("decides what to show (%s)", (_case, productId, products, expected) => {
    expect(productAttribute(productId, products)).toEqual(expected);
  });
});
