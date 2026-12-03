import { describe, expect, test } from "bun:test";

import {
  initialProductId,
  isChoosable,
  type ProductAttribute,
  productAttribute,
  resolveProductChoice,
} from "@/client/features/work-items/lib/work-item-product";

const BLOG = { id: "product-blog", name: "ブログ" };
const NOTES = { id: "product-notes", name: "メモ" };
const ALIVE = new Set([BLOG.id]);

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

describe("initialProductId", () => {
  test.each<[string, readonly (typeof BLOG)[], string | null]>([
    ["no product", [], null],
    ["only one product", [BLOG], BLOG.id],
    ["two products", [BLOG, NOTES], null],
  ])("picks the initial product (%s)", (_case, products, expected) => {
    expect(initialProductId(products)).toBe(expected);
  });
});

describe("isChoosable", () => {
  test.each<[string, string | null, boolean]>([
    ["undecided", null, true],
    ["alive product", BLOG.id, true],
    ["deleted product", "product-gone", false],
  ])(
    "judges whether the product can be chosen (%s)",
    (_case, productId, expected) => {
      expect(isChoosable(productId, ALIVE)).toBe(expected);
    },
  );
});

describe("resolveProductChoice", () => {
  test.each<[string, string | null | undefined, string | null]>([
    ["not chosen", undefined, "initial"],
    ["chose undecided", null, null],
    ["chose an alive product", BLOG.id, BLOG.id],
    ["chose a deleted product", "product-gone", "initial"],
  ])("decides the product to show and save (%s)", (_case, choice, expected) => {
    expect(resolveProductChoice(choice, ALIVE, "initial")).toBe(expected);
  });
});
