import { describe, expect, test } from "bun:test";

import type { ApiFieldError } from "@/client/features/work-items/api/work-items-api";
import {
  initialProductId,
  isChoosable,
  type ProductAttribute,
  productAttribute,
  resolveProductChoice,
  undecideDeletedProduct,
} from "@/client/features/work-items/lib/work-item-product";

const BLOG = { id: "product-blog", name: "ブログ", repositories: [] };
const NOTES = { id: "product-notes", name: "メモ", repositories: [] };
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
  ])(
    "picks the initial product outside a product page (%s)",
    (_case, products, expected) => {
      expect(initialProductId(products, undefined)).toBe(expected);
    },
  );

  test("picks the product of the page it was opened on", () => {
    expect(initialProductId([BLOG, NOTES], NOTES.id)).toBe(NOTES.id);
  });

  test("falls back when the product of the page is not alive", () => {
    expect(initialProductId([BLOG], "product-gone")).toBe(BLOG.id);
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

describe("undecideDeletedProduct", () => {
  const deleted: ApiFieldError[] = [
    { field: "productId", code: "invalid_value" },
  ];

  test.each<[string, string | null | undefined]>([
    ["not chosen", undefined],
    ["chose a product", "product-gone"],
  ])(
    "chooses undecided after the product was deleted (%s)",
    (_case, productId) => {
      expect(
        undecideDeletedProduct({ title: "a", productId }, deleted).productId,
      ).toBeNull();
    },
  );

  test.each<[string, readonly ApiFieldError[]]>([
    ["no error", []],
    ["error on another field", [{ field: "title", code: "required" }]],
    ["locked product", [{ field: "productId", code: "locked" }]],
  ])(
    "returns the same values without a deleted product (%s)",
    (_case, errors) => {
      const values = { title: "a", productId: "product-blog" };

      expect(undecideDeletedProduct(values, errors)).toBe(values);
    },
  );
});
