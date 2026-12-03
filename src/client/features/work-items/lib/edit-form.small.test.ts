import { describe, expect, test } from "bun:test";

import {
  changedFields,
  editDraftKey,
  keepAliveProduct,
  parseEditDraft,
  rebaseEditValues,
  serializeEditDraft,
} from "@/client/features/work-items/lib/edit-form";

const SAVED = {
  title: "Title",
  kind: "feature",
  description: "Body",
  productId: null,
  repository: null,
} as const;

const ALIVE = new Set(["product-blog"]);

describe("editDraftKey", () => {
  test("keys the draft by the item", () => {
    expect(editDraftKey("item-a")).toBe("work-item-edit-draft:item-a");
  });
});

describe("parseEditDraft", () => {
  test("reads a saved draft", () => {
    expect(
      parseEditDraft(
        JSON.stringify({ title: "New", kind: "bug", description: "" }),
        SAVED,
      ),
    ).toEqual({
      title: "New",
      kind: "bug",
      description: "",
      productId: null,
      repository: null,
    });
  });

  test("falls back to the saved kind for an unknown kind", () => {
    expect(
      parseEditDraft(
        JSON.stringify({ title: "New", kind: "epic", description: "" }),
        { ...SAVED, kind: "chore" },
      ),
    ).toEqual({
      title: "New",
      kind: "chore",
      description: "",
      productId: null,
      repository: null,
    });
  });

  test.each([
    ["nothing saved", null],
    ["not JSON", "{"],
    [
      "unknown key",
      JSON.stringify({ title: "", kind: "bug", description: "", extra: 1 }),
    ],
    ["missing key", JSON.stringify({ title: "", description: "" })],
  ])("reads nothing from an unusable value (%s)", (_case, saved) => {
    expect(parseEditDraft(saved, SAVED)).toBeUndefined();
  });

  test("reads the chosen product", () => {
    expect(
      parseEditDraft(
        JSON.stringify({ ...SAVED, productId: "product-blog" }),
        SAVED,
      )?.productId,
    ).toBe("product-blog");
  });

  test("reads a draft without a product as the saved product", () => {
    expect(
      parseEditDraft(
        JSON.stringify({ title: "New", kind: "bug", description: "" }),
        { ...SAVED, productId: "product-blog" },
      )?.productId,
    ).toBe("product-blog");
  });

  test("reads the chosen repository", () => {
    expect(
      parseEditDraft(
        JSON.stringify({ ...SAVED, repository: "acme/web" }),
        SAVED,
      )?.repository,
    ).toBe("acme/web");
  });

  test("reads a draft without a repository as the saved repository", () => {
    expect(
      parseEditDraft(
        JSON.stringify({ title: "New", kind: "bug", description: "" }),
        { ...SAVED, repository: "acme/web" },
      )?.repository,
    ).toBe("acme/web");
  });
});

describe("changedFields", () => {
  test.each([
    ["title", { ...SAVED, title: "New" }, { title: "New" }],
    ["kind", { ...SAVED, kind: "bug" }, { kind: "bug" }],
    ["description", { ...SAVED, description: "New" }, { description: "New" }],
    ["whitespace only", { ...SAVED, title: "Title " }, { title: "Title " }],
    [
      "product",
      { ...SAVED, productId: "product-blog" },
      { productId: "product-blog" },
    ],
    [
      "repository",
      { ...SAVED, repository: "acme/web" },
      { repository: "acme/web" },
    ],
  ] as const)(
    "returns only the changed fields (%s)",
    (_case, values, expected) => {
      expect(changedFields(values, SAVED)).toEqual(expected);
    },
  );

  test("returns undefined when nothing changed", () => {
    expect(changedFields(SAVED, SAVED)).toBeUndefined();
  });
});

describe("serializeEditDraft", () => {
  test("saves the title, kind and description of a changed input", () => {
    expect(serializeEditDraft({ ...SAVED, kind: "bug" }, SAVED)).toBe(
      JSON.stringify({ title: "Title", kind: "bug", description: "Body" }),
    );
  });

  test.each<[string, string | null]>([
    ["product", "product-blog"],
    ["undecided", null],
  ])("saves a product the user changed (%s)", (_case, productId) => {
    expect(
      serializeEditDraft(
        { ...SAVED, productId },
        { ...SAVED, productId: "product-old" },
      ),
    ).toBe(
      JSON.stringify({
        title: "Title",
        kind: "feature",
        description: "Body",
        productId,
      }),
    );
  });

  test("does not save a product the user did not touch", () => {
    const saved = { ...SAVED, productId: "product-blog" };

    expect(serializeEditDraft({ ...saved, title: "New" }, saved)).toBe(
      JSON.stringify({ title: "New", kind: "feature", description: "Body" }),
    );
  });

  test("saves a repository the user changed", () => {
    expect(
      serializeEditDraft(
        { ...SAVED, repository: null },
        { ...SAVED, repository: "acme/web" },
      ),
    ).toBe(
      JSON.stringify({
        title: "Title",
        kind: "feature",
        description: "Body",
        repository: null,
      }),
    );
  });

  test("does not save a repository the user did not touch", () => {
    const saved = { ...SAVED, repository: "acme/web" };

    expect(serializeEditDraft({ ...saved, title: "New" }, saved)).toBe(
      JSON.stringify({ title: "New", kind: "feature", description: "Body" }),
    );
  });

  test("removes the draft when the input matches the saved values", () => {
    expect(serializeEditDraft(SAVED, SAVED)).toBeNull();
  });

  test("keeps the restored product after a draft written while it was deleted", () => {
    // 消したプロダクトの項目は、未定として読まれる。
    const savedWhileDeleted = { ...SAVED, productId: null };
    const draft = serializeEditDraft(
      { ...savedWhileDeleted, title: "New" },
      savedWhileDeleted,
    );

    expect(
      parseEditDraft(draft, { ...SAVED, productId: "product-blog" })?.productId,
    ).toBe("product-blog");
  });
});

describe("keepAliveProduct", () => {
  const FALLBACK = { productId: "fallback", repository: "acme/fallback" };

  test.each<[string, string | null, string | null]>([
    ["undecided", null, null],
    ["alive product", "product-blog", "product-blog"],
    ["deleted product", "product-gone", "fallback"],
  ])(
    "keeps only a product that can be chosen (%s)",
    (_case, productId, expected) => {
      expect(
        keepAliveProduct({ ...SAVED, productId }, FALLBACK, ALIVE).productId,
      ).toBe(expected);
    },
  );

  test("goes back to the fallback repository with the fallback product", () => {
    expect(
      keepAliveProduct(
        { ...SAVED, productId: "product-gone", repository: null },
        FALLBACK,
        ALIVE,
      ).repository,
    ).toBe("acme/fallback");
  });

  test("returns the same values when nothing changes", () => {
    const values = { ...SAVED, productId: "product-blog" };

    expect(keepAliveProduct(values, SAVED, ALIVE)).toBe(values);
  });
});

describe("rebaseEditValues", () => {
  const RELOADED = {
    title: "Reloaded",
    kind: "bug",
    description: "Reloaded body",
    productId: null,
    repository: null,
  } as const;

  test("takes the reloaded values for fields left as saved", () => {
    expect(rebaseEditValues(SAVED, SAVED, RELOADED, new Set())).toEqual(
      RELOADED,
    );
  });

  test("keeps the fields the user changed", () => {
    const typed = {
      title: "Typed",
      kind: "chore",
      description: "Typed",
      productId: null,
      repository: "acme/typed",
    } as const;
    expect(rebaseEditValues(typed, SAVED, RELOADED, new Set())).toEqual(typed);
  });

  test("follows the reloaded product when the product was not touched", () => {
    expect(
      rebaseEditValues(
        SAVED,
        SAVED,
        { ...SAVED, productId: "product-blog" },
        ALIVE,
      ).productId,
    ).toBe("product-blog");
  });

  test("keeps a touched product", () => {
    expect(
      rebaseEditValues(
        { ...SAVED, productId: "product-blog" },
        SAVED,
        { ...SAVED, title: "Reloaded" },
        ALIVE,
      ).productId,
    ).toBe("product-blog");
  });

  test("follows the reloaded repository when the repository was not touched", () => {
    expect(
      rebaseEditValues(
        SAVED,
        SAVED,
        { ...SAVED, repository: "acme/web" },
        ALIVE,
      ).repository,
    ).toBe("acme/web");
  });

  test("goes back to the saved product when the touched product is gone", () => {
    expect(
      rebaseEditValues(
        { ...SAVED, productId: "product-gone" },
        SAVED,
        { ...SAVED, productId: "product-blog" },
        ALIVE,
      ).productId,
    ).toBe("product-blog");
  });
});
