import { describe, expect, test } from "bun:test";

import {
  addedMessage,
  addedToastMessage,
  type AddFormValues,
  createEmptyForm,
  isBlankForm,
  settleProductOnOpen,
} from "@/client/features/work-items/lib/add-form";

function formWith(overrides: Partial<AddFormValues>): AddFormValues {
  return { ...createEmptyForm(), ...overrides };
}

describe("createEmptyForm", () => {
  test("starts empty with the feature kind and no product or repository chosen", () => {
    expect(createEmptyForm()).toEqual({
      title: "",
      kind: "feature",
      description: "",
      productId: undefined,
      repository: undefined,
    });
  });
});

describe("isBlankForm", () => {
  test.each<[string, AddFormValues, boolean]>([
    ["empty", createEmptyForm(), true],
    ["title", formWith({ title: "a" }), false],
    ["description", formWith({ description: "a" }), false],
    ["kind only", formWith({ kind: "bug" }), true],
    ["product only", formWith({ productId: "product-blog" }), true],
  ])("judges whether anything is written (%s)", (_case, values, expected) => {
    expect(isBlankForm(values)).toBe(expected);
  });
});

describe("settleProductOnOpen", () => {
  const alive = new Set(["product-blog"]);

  test.each<[string, AddFormValues, string | null | undefined]>([
    ["not chosen", formWith({ title: "a" }), undefined],
    [
      "alive product with input",
      formWith({ title: "a", productId: "product-blog" }),
      "product-blog",
    ],
    ["undecided with input", formWith({ title: "a", productId: null }), null],
    [
      "deleted product with input",
      formWith({ title: "a", productId: "product-gone" }),
      undefined,
    ],
    [
      "alive product without input",
      formWith({ productId: "product-blog" }),
      undefined,
    ],
  ])(
    "settles the product when the dialog opens (%s)",
    (_case, values, expected) => {
      expect(settleProductOnOpen(values, alive).productId).toBe(expected);
    },
  );

  test.each<[string, AddFormValues, string | undefined]>([
    [
      "alive product with input",
      formWith({
        title: "a",
        productId: "product-blog",
        repository: "acme/web",
      }),
      "acme/web",
    ],
    [
      "product not chosen with input",
      formWith({ title: "a", repository: "acme/web" }),
      "acme/web",
    ],
    [
      "deleted product with input",
      formWith({
        title: "a",
        productId: "product-gone",
        repository: "acme/web",
      }),
      undefined,
    ],
    ["without input", formWith({ repository: "acme/web" }), undefined],
    [
      "product without input",
      formWith({ productId: "product-blog", repository: "acme/web" }),
      undefined,
    ],
  ])(
    "settles the repository with the product when the dialog opens (%s)",
    (_case, values, expected) => {
      expect(settleProductOnOpen(values, alive).repository).toBe(expected);
    },
  );

  test("returns the same values when nothing changes", () => {
    const values = formWith({ title: "a", productId: "product-blog" });

    expect(settleProductOnOpen(values, alive)).toBe(values);
  });
});

describe("addedToastMessage", () => {
  test("quotes the title and keeps the verb apart", () => {
    expect(addedToastMessage("Reset password")).toEqual({
      quoted: "Reset password",
      after: "を追加しました",
    });
  });
});

describe("addedMessage", () => {
  test("quotes the title in the added message", () => {
    expect(addedMessage("Reset password")).toBe(
      "「Reset password」を追加しました",
    );
  });
});
