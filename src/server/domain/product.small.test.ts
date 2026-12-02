import { describe, expect, test } from "bun:test";

import {
  applyProductRename,
  createProduct,
  type ProductValues,
  restoreProduct,
  validateProductName,
} from "@/server/domain/product";

const PRODUCT_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";
const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
// 家族の絵文字。4つの絵文字を、見えない結合子(U+200D)でつないだ、7コードポイントで見た目1文字の文字。
const FAMILY = String.fromCodePoint(
  0x1f468,
  0x200d,
  0x1f469,
  0x200d,
  0x1f467,
  0x200d,
  0x1f466,
);

describe("validateProductName", () => {
  test("trims the name", () => {
    expect(validateProductName("  ブログ  ")).toEqual({
      ok: true,
      value: "ブログ",
    });
  });

  test("normalizes a decomposed name to NFC", () => {
    // 整形ツールが文字を書き換えても崩れないよう、コードポイントから組み立てる。
    // 入力は Caf に続けて e と結合用のアクセント(U+0301)の2文字、期待は Caf に続けて合成済みの é(U+00E9)の1文字。
    const decomposed = String.fromCodePoint(0x43, 0x61, 0x66, 0x65, 0x301);
    const composed = String.fromCodePoint(0x43, 0x61, 0x66, 0xe9);

    expect(validateProductName(decomposed)).toEqual({
      ok: true,
      value: composed,
    });
  });

  test("keeps the case of the name", () => {
    expect(validateProductName("AFK Factory")).toEqual({
      ok: true,
      value: "AFK Factory",
    });
  });

  test.each([
    ["100 letters", "a".repeat(100)],
    ["100 combined emoji", FAMILY.repeat(100)],
  ])("accepts a name within the limit (%s)", (_case, name) => {
    expect(validateProductName(name).ok).toBe(true);
  });

  test.each([
    ["empty", ""],
    ["blank", "   "],
  ])("requires a name (%s)", (_case, name) => {
    expect(validateProductName(name)).toEqual({
      ok: false,
      errors: [{ field: "name", code: "required" }],
    });
  });

  test("rejects a name over the limit", () => {
    expect(validateProductName("a".repeat(101))).toEqual({
      ok: false,
      errors: [{ field: "name", code: "too_long", max: 100 }],
    });
  });
});

describe("createProduct", () => {
  test("creates a product with the id and the time", () => {
    const product = createProduct("ブログ", {
      generateId: () => PRODUCT_ID,
      now: () => CREATED_AT,
    });

    expect(product).toEqual({
      id: PRODUCT_ID,
      name: "ブログ",
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
  });

  test("uses one reading of the clock for both times", () => {
    let readings = 0;

    const product = createProduct("ブログ", {
      generateId: () => PRODUCT_ID,
      now: () => {
        readings += 1;
        return new Date(readings * 1000);
      },
    });

    expect(product.updatedAt).toEqual(product.createdAt);
  });
});

describe("applyProductRename", () => {
  test("returns the new name", () => {
    expect(applyProductRename({ name: "ブログ" }, "日記")).toBe("日記");
  });

  test("treats a change of case as a change", () => {
    expect(applyProductRename({ name: "blog" }, "Blog")).toBe("Blog");
  });

  test("returns undefined when the name stays the same", () => {
    expect(applyProductRename({ name: "ブログ" }, "ブログ")).toBeUndefined();
  });
});

const STORED: ProductValues = {
  id: PRODUCT_ID,
  name: "a".repeat(300),
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
};

describe("restoreProduct", () => {
  test("restores a stored row without checking the limits", () => {
    expect(restoreProduct(STORED)).toEqual({ ok: true, value: STORED });
  });

  test.each<[string, Partial<ProductValues>, string]>([
    ["invalid creation time", { createdAt: new Date(Number.NaN) }, "createdAt"],
    ["invalid update time", { updatedAt: new Date(Number.NaN) }, "updatedAt"],
  ])("rejects a broken stored value (%s)", (_case, overrides, field) => {
    expect(restoreProduct({ ...STORED, ...overrides })).toEqual({
      ok: false,
      errors: [{ field, code: "invalid_value" }],
    });
  });

  test("reports createdAt and updatedAt in this order", () => {
    const broken = {
      ...STORED,
      createdAt: new Date(Number.NaN),
      updatedAt: new Date(Number.NaN),
    };

    expect(restoreProduct(broken)).toEqual({
      ok: false,
      errors: [
        { field: "createdAt", code: "invalid_value" },
        { field: "updatedAt", code: "invalid_value" },
      ],
    });
  });
});
