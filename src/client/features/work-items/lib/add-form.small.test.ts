import { describe, expect, test } from "bun:test";

import {
  addedMessage,
  addedToastMessage,
  type AddFormValues,
  createEmptyForm,
  isBlankForm,
  settleProductOnOpen,
  withKind,
} from "@/client/features/work-items/lib/add-form";
import { descriptionTemplate } from "@/shared/description-template";

function formWith(overrides: Partial<AddFormValues>): AddFormValues {
  return { ...createEmptyForm(), ...overrides };
}

describe("createEmptyForm", () => {
  test("starts with the feature template and no product or repository chosen", () => {
    expect(createEmptyForm()).toEqual({
      title: "",
      kind: "feature",
      description: descriptionTemplate("feature"),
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
    ["empty description", formWith({ description: "" }), true],
    [
      "bug template",
      formWith({ kind: "bug", description: descriptionTemplate("bug") }),
      true,
    ],
    [
      "written template",
      formWith({ description: `${descriptionTemplate("feature")}\nmemo` }),
      false,
    ],
    ["kind only", formWith({ kind: "bug" }), true],
    ["product only", formWith({ productId: "product-blog" }), true],
  ])("judges whether anything is written (%s)", (_case, values, expected) => {
    expect(isBlankForm(values)).toBe(expected);
  });
});

describe("withKind", () => {
  test.each<[string, string]>([
    ["untouched template", descriptionTemplate("feature")],
    ["empty description", ""],
  ])("swaps in the template of the new kind (%s)", (_case, description) => {
    const values = formWith({ description });

    expect(withKind(values, "bug").description).toBe(
      descriptionTemplate("bug"),
    );
  });

  test("changes the kind", () => {
    expect(withKind(createEmptyForm(), "bug").kind).toBe("bug");
  });

  test("leaves a written description untouched", () => {
    const values = formWith({ description: "memo" });

    expect(withKind(values, "bug").description).toBe("memo");
  });

  test("leaves a template with a written section untouched", () => {
    const description = `${descriptionTemplate("feature")}\nmemo`;

    expect(withKind(formWith({ description }), "bug").description).toBe(
      description,
    );
  });

  test("returns the same values when the kind does not change", () => {
    const values = formWith({ description: "" });

    expect(withKind(values, "feature")).toBe(values);
  });

  test("keeps the other fields", () => {
    const values = formWith({ title: "a", productId: "product-blog" });

    expect(withKind(values, "chore")).toMatchObject({
      title: "a",
      productId: "product-blog",
    });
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
