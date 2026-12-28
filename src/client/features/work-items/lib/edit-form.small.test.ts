import { describe, expect, test } from "bun:test";

import {
  changedFields,
  editDraftKey,
  type EditFormValues,
  keepAliveProduct,
  parseEditDraft,
  patternPickedFields,
  preStartFields,
  rebaseEditValues,
  repositoryForProduct,
  requestChanges,
  saveRequest,
  serializeEditDraft,
  shownWithFactoryChoice,
  updateBody,
} from "@/client/features/work-items/lib/edit-form";
import type { FlowPattern } from "@/shared/flow-pattern";

const SAVED = {
  title: "Title",
  kind: "feature",
  description: "Body",
  productId: null,
  repository: null,
  causedBy: null,
  pattern: null,
  factoryChooses: false,
  startAfter: "",
  recording: false,
} as const;

const CAUSE = { id: "item-16", number: 16, title: "Login" } as const;

const ALIVE = new Set(["product-blog"]);

const BLOG = {
  id: "product-blog",
  name: "ブログ",
  repositories: ["acme/api", "acme/web"],
};
const NOTES = {
  id: "product-notes",
  name: "メモ",
  repositories: ["acme/notes"],
};
const PRODUCTS = [BLOG, NOTES];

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
      causedBy: null,
      pattern: null,
      factoryChooses: false,
      startAfter: "",
      recording: false,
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
      causedBy: null,
      pattern: null,
      factoryChooses: false,
      startAfter: "",
      recording: false,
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

describe("the pattern in the edit form", () => {
  test("reads the pattern of a saved draft", () => {
    expect(
      parseEditDraft(
        JSON.stringify({
          title: "T",
          kind: "feature",
          description: "",
          pattern: "design_first",
        }),
        SAVED,
      )?.pattern,
    ).toBe("design_first");
  });

  test("reads a draft that returned to the default as no pattern", () => {
    expect(
      parseEditDraft(
        JSON.stringify({
          title: "T",
          kind: "feature",
          description: "",
          pattern: null,
        }),
        { ...SAVED, pattern: "design_first" },
      )?.pattern,
    ).toBeNull();
  });

  test("reads a draft without the pattern as the saved pattern", () => {
    expect(
      parseEditDraft(
        JSON.stringify({ title: "T", kind: "feature", description: "" }),
        { ...SAVED, pattern: "design_first" },
      )?.pattern,
    ).toBe("design_first");
  });

  test("falls back to the saved pattern for a pattern that is not one", () => {
    expect(
      parseEditDraft(
        JSON.stringify({
          title: "T",
          kind: "feature",
          description: "",
          pattern: "epic",
        }),
        { ...SAVED, pattern: "design_first" },
      )?.pattern,
    ).toBe("design_first");
  });

  test("finds the pattern among the fields that changed", () => {
    expect(changedFields({ ...SAVED, pattern: "design_first" }, SAVED)).toEqual(
      { pattern: "design_first" },
    );
  });

  test("finds a pattern that returned to the default", () => {
    expect(changedFields(SAVED, { ...SAVED, pattern: "design_first" })).toEqual(
      { pattern: null },
    );
  });

  test("writes the pattern into the draft only when it changed", () => {
    const written = serializeEditDraft(
      { ...SAVED, title: "New", pattern: "design_first" },
      SAVED,
    );

    expect(JSON.parse(written ?? "{}")).toMatchObject({
      pattern: "design_first",
    });
  });

  test("does not write the pattern into the draft when it did not change", () => {
    const written = serializeEditDraft({ ...SAVED, title: "New" }, SAVED);

    expect(JSON.parse(written ?? "{}")).not.toHaveProperty("pattern");
  });

  test("follows the reloaded pattern when it was not touched", () => {
    const reloaded = { ...SAVED, pattern: "design_first" } as const;

    expect(rebaseEditValues(SAVED, SAVED, reloaded, new Set()).pattern).toBe(
      "design_first",
    );
  });

  test("keeps the pattern that the user picked when the item is reloaded", () => {
    const picked = { ...SAVED, pattern: "design_first" } as const;

    expect(rebaseEditValues(picked, SAVED, SAVED, new Set()).pattern).toBe(
      "design_first",
    );
  });

  describe("when the user turned the box off before the factory chose", () => {
    // 判断を待つタスク(入っている)を開き、切って、文書のチェックボックスは空のままにした。その間に、ファクトリーが選んだ。
    const AWAITING = { ...SAVED, factoryChooses: true } as const;
    const TURNED_OFF = { ...AWAITING, factoryChooses: false } as const;
    const CHOSEN = {
      ...SAVED,
      pattern: "requirements_first",
      factoryChooses: true,
    } as const;

    test("keeps the empty pattern instead of taking the choice of the factory", () => {
      expect(
        rebaseEditValues(TURNED_OFF, AWAITING, CHOSEN, new Set()).pattern,
      ).toBeNull();
    });

    test("keeps the box off", () => {
      expect(
        rebaseEditValues(TURNED_OFF, AWAITING, CHOSEN, new Set())
          .factoryChooses,
      ).toBe(false);
    });

    test("sends the empty pattern as the choice of the person when it is saved", () => {
      const rebased = rebaseEditValues(TURNED_OFF, AWAITING, CHOSEN, new Set());

      expect(saveRequest(rebased, CHOSEN, [])).toEqual({ pattern: null });
    });
  });

  test("sends the pattern in the body of the update", () => {
    expect(updateBody({ pattern: "design_first" }, SAVED)).toEqual({
      pattern: "design_first",
    });
  });

  test("sends null to return to the default pattern", () => {
    expect(updateBody({ pattern: null }, SAVED)).toEqual({ pattern: null });
  });
});

describe("parseEditDraft for the cause", () => {
  test("reads the chosen cause", () => {
    expect(
      parseEditDraft(JSON.stringify({ ...SAVED, causedBy: CAUSE }), SAVED)
        ?.causedBy,
    ).toEqual(CAUSE);
  });

  test("reads that the cause was removed", () => {
    expect(
      parseEditDraft(JSON.stringify({ ...SAVED, causedBy: null }), {
        ...SAVED,
        causedBy: CAUSE,
      })?.causedBy,
    ).toBeNull();
  });

  test("reads a draft without a cause as the saved cause", () => {
    expect(
      parseEditDraft(
        JSON.stringify({ title: "New", kind: "bug", description: "" }),
        { ...SAVED, causedBy: CAUSE },
      )?.causedBy,
    ).toEqual(CAUSE);
  });
});

describe("changedFields for the cause", () => {
  test("reports a cause that was chosen", () => {
    expect(changedFields({ ...SAVED, causedBy: CAUSE }, SAVED)).toEqual({
      causedBy: CAUSE,
    });
  });

  test("reports that the cause was removed", () => {
    expect(changedFields(SAVED, { ...SAVED, causedBy: CAUSE })).toEqual({
      causedBy: null,
    });
  });

  test("reports nothing for the same cause with another title", () => {
    expect(
      changedFields(
        { ...SAVED, causedBy: { ...CAUSE, title: "Renamed" } },
        { ...SAVED, causedBy: CAUSE },
      ),
    ).toBeUndefined();
  });
});

describe("serializeEditDraft for the cause", () => {
  test("saves a cause that was chosen", () => {
    expect(
      serializeEditDraft({ ...SAVED, title: "New", causedBy: CAUSE }, SAVED),
    ).toBe(
      JSON.stringify({
        title: "New",
        kind: "feature",
        description: "Body",
        causedBy: CAUSE,
      }),
    );
  });

  test("saves the cause without the status of the row it was chosen from", () => {
    const row = { ...CAUSE, status: "done" };

    expect(
      serializeEditDraft({ ...SAVED, title: "New", causedBy: row }, SAVED),
    ).toBe(
      JSON.stringify({
        title: "New",
        kind: "feature",
        description: "Body",
        causedBy: CAUSE,
      }),
    );
  });

  test("leaves the cause out when it is as saved", () => {
    expect(
      serializeEditDraft(
        { ...SAVED, title: "New", causedBy: CAUSE },
        { ...SAVED, causedBy: CAUSE },
      ),
    ).toBe(
      JSON.stringify({ title: "New", kind: "feature", description: "Body" }),
    );
  });
});

describe("the pattern in the edit form", () => {
  test("reads the pattern of a saved draft", () => {
    expect(
      parseEditDraft(
        JSON.stringify({
          title: "T",
          kind: "feature",
          description: "",
          pattern: "design_first",
        }),
        SAVED,
      )?.pattern,
    ).toBe("design_first");
  });

  test("reads a draft that returned to the default as no pattern", () => {
    expect(
      parseEditDraft(
        JSON.stringify({
          title: "T",
          kind: "feature",
          description: "",
          pattern: null,
        }),
        { ...SAVED, pattern: "design_first" },
      )?.pattern,
    ).toBeNull();
  });

  test("reads a draft without the pattern as the saved pattern", () => {
    expect(
      parseEditDraft(
        JSON.stringify({ title: "T", kind: "feature", description: "" }),
        { ...SAVED, pattern: "design_first" },
      )?.pattern,
    ).toBe("design_first");
  });

  test("falls back to the saved pattern for a pattern that is not one", () => {
    expect(
      parseEditDraft(
        JSON.stringify({
          title: "T",
          kind: "feature",
          description: "",
          pattern: "epic",
        }),
        { ...SAVED, pattern: "design_first" },
      )?.pattern,
    ).toBe("design_first");
  });

  test("finds the pattern among the fields that changed", () => {
    expect(changedFields({ ...SAVED, pattern: "design_first" }, SAVED)).toEqual(
      { pattern: "design_first" },
    );
  });

  test("finds a pattern that returned to the default", () => {
    expect(changedFields(SAVED, { ...SAVED, pattern: "design_first" })).toEqual(
      { pattern: null },
    );
  });

  test("writes the pattern into the draft only when it changed", () => {
    expect(
      JSON.parse(
        serializeEditDraft(
          { ...SAVED, title: "New", pattern: "design_first" },
          SAVED,
        ) ?? "{}",
      ),
    ).toMatchObject({ pattern: "design_first" });
  });

  test("does not write the pattern into the draft when it did not change", () => {
    expect(
      JSON.parse(serializeEditDraft({ ...SAVED, title: "New" }, SAVED) ?? "{}"),
    ).not.toHaveProperty("pattern");
  });

  test("follows the reloaded pattern when it was not touched", () => {
    expect(
      rebaseEditValues(
        SAVED,
        SAVED,
        { ...SAVED, pattern: "design_first" },
        new Set(),
      ).pattern,
    ).toBe("design_first");
  });

  test("keeps the pattern that the user picked when the item is reloaded", () => {
    expect(
      rebaseEditValues(
        { ...SAVED, pattern: "design_first" },
        SAVED,
        SAVED,
        new Set(),
      ).pattern,
    ).toBe("design_first");
  });

  test("sends the pattern in the body of the update", () => {
    expect(updateBody({ pattern: "design_first" }, SAVED)).toEqual({
      pattern: "design_first",
    });
  });

  test("sends null to return to the default pattern", () => {
    expect(updateBody({ pattern: null }, SAVED)).toEqual({ pattern: null });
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
    // 消したプロダクトのタスクは、未定として読まれる。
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
    causedBy: null,
    pattern: null,
    factoryChooses: false,
    startAfter: "2026-12-24T17:00",
    recording: true,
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
      causedBy: null,
      pattern: null,
      factoryChooses: false,
      startAfter: "2026-12-25T09:00",
      recording: true,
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

describe("rebaseEditValues for the cause", () => {
  test("follows the reloaded cause when the cause was not touched", () => {
    expect(
      rebaseEditValues(SAVED, SAVED, { ...SAVED, causedBy: CAUSE }, new Set())
        .causedBy,
    ).toEqual(CAUSE);
  });

  test("keeps a cause that was touched", () => {
    expect(
      rebaseEditValues(
        { ...SAVED, causedBy: CAUSE },
        SAVED,
        { ...SAVED, title: "Reloaded" },
        new Set(),
      ).causedBy,
    ).toEqual(CAUSE);
  });
});

describe("repositoryForProduct", () => {
  test.each<[string, string | null, string | null]>([
    ["back to the saved product", BLOG.id, "acme/web"],
    ["another product", NOTES.id, null],
    ["undecided", null, null],
  ])("decides the repository (%s)", (_case, productId, expected) => {
    const baseline = { productId: BLOG.id, repository: "acme/web" };

    expect(repositoryForProduct(productId, baseline, null, PRODUCTS)).toBe(
      expected,
    );
  });

  describe("for an item from an Issue", () => {
    const UNDECIDED = { productId: null, repository: null };

    test("selects the repository of the Issue that the chosen product has", () => {
      expect(
        repositoryForProduct(
          BLOG.id,
          UNDECIDED,
          { repository: "acme/api" },
          PRODUCTS,
        ),
      ).toBe("acme/api");
    });

    test("selects it in the spelling that the product registered", () => {
      expect(
        repositoryForProduct(
          BLOG.id,
          UNDECIDED,
          { repository: "ACME/Api" },
          PRODUCTS,
        ),
      ).toBe("acme/api");
    });

    test("selects nothing when the chosen product does not have the repository of the Issue", () => {
      expect(
        repositoryForProduct(
          BLOG.id,
          UNDECIDED,
          { repository: "acme/other" },
          PRODUCTS,
        ),
      ).toBeNull();
    });

    test("selects nothing in a product that has one repository", () => {
      expect(
        repositoryForProduct(
          NOTES.id,
          UNDECIDED,
          { repository: "acme/notes" },
          PRODUCTS,
        ),
      ).toBeNull();
    });

    test("selects nothing for the undecided product", () => {
      expect(
        repositoryForProduct(
          null,
          { productId: BLOG.id, repository: "acme/web" },
          { repository: "acme/api" },
          PRODUCTS,
        ),
      ).toBeNull();
    });

    test("goes back to the saved repository when the saved product is chosen again", () => {
      expect(
        repositoryForProduct(
          BLOG.id,
          { productId: BLOG.id, repository: "acme/web" },
          { repository: "acme/api" },
          PRODUCTS,
        ),
      ).toBe("acme/web");
    });
  });
});

describe("requestChanges", () => {
  test.each<
    [string, Partial<EditFormValues>, EditFormValues, string | null | undefined]
  >([
    [
      "repository chosen in the product",
      { repository: "acme/web" },
      { ...SAVED, productId: BLOG.id, repository: "acme/web" },
      "acme/web",
    ],
    [
      "repository removed from the product",
      { repository: "acme/gone" },
      { ...SAVED, productId: BLOG.id, repository: "acme/gone" },
      null,
    ],
    [
      "product changed while the shown repository stays",
      { productId: BLOG.id },
      { ...SAVED, productId: BLOG.id, repository: "acme/web" },
      "acme/web",
    ],
    [
      "neither product nor repository changed",
      { title: "New" },
      { ...SAVED, title: "New", productId: BLOG.id, repository: "acme/web" },
      undefined,
    ],
  ])(
    "resolves the repository to send (%s)",
    (_case, changed, shown, expected) => {
      expect(requestChanges(changed, shown, PRODUCTS).repository).toBe(
        expected,
      );
    },
  );

  test("keeps the other changed fields", () => {
    const changed = { title: "New" };

    expect(requestChanges(changed, { ...SAVED, title: "New" }, PRODUCTS)).toBe(
      changed,
    );
  });
});

describe("updateBody", () => {
  const BUG = { kind: "bug" } as const;

  test("sends the id of the cause that was chosen", () => {
    expect(updateBody({ causedBy: CAUSE }, BUG)).toEqual({
      causedBy: "item-16",
    });
  });

  test("sends null when the cause was removed", () => {
    expect(updateBody({ causedBy: null }, BUG)).toEqual({ causedBy: null });
  });

  test("leaves the cause out when it did not change", () => {
    expect(updateBody({ title: "New" }, BUG)).toEqual({ title: "New" });
  });

  test("sends null when the kind leaves a bug, whatever the input holds", () => {
    expect(updateBody({ kind: "feature" }, BUG)).toEqual({
      kind: "feature",
      causedBy: null,
    });
  });

  test("replaces a cause with null when the kind leaves a bug", () => {
    expect(updateBody({ kind: "chore", causedBy: CAUSE }, BUG)).toEqual({
      kind: "chore",
      causedBy: null,
    });
  });

  test("leaves the cause out when the kind changes between kinds that have none", () => {
    expect(updateBody({ kind: "chore" }, { kind: "feature" })).toEqual({
      kind: "chore",
    });
  });

  test("keeps the cause when the kind changes to a bug", () => {
    expect(
      updateBody({ kind: "bug", causedBy: CAUSE }, { kind: "feature" }),
    ).toEqual({ kind: "bug", causedBy: "item-16" });
  });
});

// ファクトリーに任せる。保存した値が、ファクトリーに任せている(入っている)形。
const FACTORY = { ...SAVED, factoryChooses: true } as const;
// ファクトリーが、要件から始めるパターンを選んだ形。
const FACTORY_CHOSE = { ...FACTORY, pattern: "requirements_first" } as const;
// 人が、設計から始めるパターンを選んだ形(入っていない)。
const HUMAN_CHOSE = {
  ...SAVED,
  pattern: "design_first",
  factoryChooses: false,
} as const;

describe("factoryChooses in the edit form", () => {
  test("reads a draft that turned it off", () => {
    expect(
      parseEditDraft(
        JSON.stringify({
          title: "T",
          kind: "feature",
          description: "",
          factoryChooses: false,
        }),
        FACTORY,
      )?.factoryChooses,
    ).toBe(false);
  });

  test("reads a draft without it as the saved value", () => {
    expect(
      parseEditDraft(
        JSON.stringify({ title: "T", kind: "feature", description: "" }),
        FACTORY,
      )?.factoryChooses,
    ).toBe(true);
  });

  test("finds it among the fields that changed", () => {
    expect(
      changedFields({ ...FACTORY, factoryChooses: false }, FACTORY),
    ).toEqual({ factoryChooses: false });
  });

  test("finds nothing when it did not change", () => {
    expect(changedFields(FACTORY, FACTORY)).toBeUndefined();
  });

  test("writes it into the draft only when it changed", () => {
    expect(
      JSON.parse(
        serializeEditDraft({ ...FACTORY, factoryChooses: false }, FACTORY) ??
          "{}",
      ),
    ).toMatchObject({ factoryChooses: false });
  });

  test("does not write it into the draft when it did not change", () => {
    expect(
      JSON.parse(
        serializeEditDraft({ ...FACTORY, title: "New" }, FACTORY) ?? "{}",
      ),
    ).not.toHaveProperty("factoryChooses");
  });

  test("follows the reloaded value when it was not touched", () => {
    expect(
      rebaseEditValues(FACTORY, FACTORY, HUMAN_CHOSE, new Set()).factoryChooses,
    ).toBe(false);
  });

  test("keeps the value that the user set when the item is reloaded", () => {
    expect(
      rebaseEditValues(
        { ...FACTORY, factoryChooses: false },
        FACTORY,
        FACTORY,
        new Set(),
      ).factoryChooses,
    ).toBe(false);
  });
});

describe("shownWithFactoryChoice", () => {
  test("shows the default pattern while it is on for an item that is not saved yet", () => {
    expect(
      shownWithFactoryChoice<
        Pick<EditFormValues, "pattern" | "factoryChooses">
      >({ pattern: "design_first", factoryChooses: true }).pattern,
    ).toBeNull();
  });

  test("shows the choice of the factory while it is on", () => {
    expect(
      shownWithFactoryChoice<EditFormValues>(
        { ...FACTORY_CHOSE, pattern: "design_first" },
        FACTORY_CHOSE,
      ).pattern,
    ).toBe("requirements_first");
  });

  test("shows the default pattern while it is on for an item that a human chose", () => {
    expect(
      shownWithFactoryChoice(
        { ...HUMAN_CHOSE, factoryChooses: true },
        HUMAN_CHOSE,
      ).pattern,
    ).toBeNull();
  });

  test("keeps the pattern of the input while it is off", () => {
    expect(
      shownWithFactoryChoice(
        { ...FACTORY_CHOSE, factoryChooses: false, pattern: "design_first" },
        FACTORY_CHOSE,
      ).pattern,
    ).toBe("design_first");
  });
});

describe("requestChanges and factoryChooses", () => {
  test("sends the pattern that the box shows when it is turned off", () => {
    expect(
      requestChanges(
        { factoryChooses: false },
        { ...FACTORY_CHOSE, factoryChooses: false },
        [],
      ),
    ).toEqual({ factoryChooses: false, pattern: "requirements_first" });
  });

  test("sends the default pattern as null when it is turned off", () => {
    expect(
      requestChanges(
        { factoryChooses: false },
        { ...FACTORY, factoryChooses: false },
        [],
      ),
    ).toEqual({ factoryChooses: false, pattern: null });
  });

  test("keeps the other changes when it is turned off", () => {
    expect(
      requestChanges(
        { factoryChooses: false, title: "New" },
        { ...FACTORY, title: "New", factoryChooses: false },
        [],
      ),
    ).toEqual({ factoryChooses: false, title: "New", pattern: null });
  });
});

describe("updateBody and factoryChooses", () => {
  test("asks the server to return the choice to the factory when it is turned on", () => {
    expect(
      updateBody({ factoryChooses: true, pattern: null }, HUMAN_CHOSE),
    ).toEqual({ returnPatternToFactory: true });
  });

  test("does not send the pattern when it is turned on", () => {
    expect(
      updateBody({ factoryChooses: true, pattern: null }, HUMAN_CHOSE),
    ).not.toHaveProperty("pattern");
  });

  test("sends the pattern when it is turned off", () => {
    expect(
      updateBody(
        { factoryChooses: false, pattern: "requirements_first" },
        FACTORY_CHOSE,
      ),
    ).toEqual({ pattern: "requirements_first" });
  });

  test("sends the default pattern as null when it is turned off", () => {
    expect(
      updateBody({ factoryChooses: false, pattern: null }, FACTORY),
    ).toEqual({ pattern: null });
  });

  test("keeps the other fields when it is turned on", () => {
    expect(
      updateBody({ factoryChooses: true, title: "New" }, HUMAN_CHOSE),
    ).toEqual({ title: "New", returnPatternToFactory: true });
  });

  test("sends nothing for it when it did not change", () => {
    expect(updateBody({ title: "New" }, FACTORY)).toEqual({ title: "New" });
  });
});

describe("the pattern that the input keeps while factoryChooses is on", () => {
  const ON_WITH_OWN_PATTERN = {
    ...HUMAN_CHOSE,
    pattern: "requirements_first",
    factoryChooses: true,
  } as const;

  test("ignores the pattern of the input when it compares an item that was on", () => {
    expect(
      changedFields(
        { ...FACTORY_CHOSE, pattern: "design_first" },
        FACTORY_CHOSE,
      ),
    ).toBeUndefined();
  });

  test("finds only the switch when it is turned on for an item that a human chose", () => {
    expect(changedFields(ON_WITH_OWN_PATTERN, HUMAN_CHOSE)).toEqual({
      factoryChooses: true,
    });
  });

  test("still finds the pattern while it is off", () => {
    expect(
      changedFields(
        { ...HUMAN_CHOSE, pattern: "requirements_first" },
        HUMAN_CHOSE,
      ),
    ).toEqual({ pattern: "requirements_first" });
  });

  test("writes the pattern that the person had into the draft while it is on", () => {
    expect(
      JSON.parse(serializeEditDraft(ON_WITH_OWN_PATTERN, HUMAN_CHOSE) ?? "{}"),
    ).toMatchObject({ pattern: "requirements_first", factoryChooses: true });
  });

  test("brings the pattern back from the draft so that turning it off shows the earlier choice", () => {
    expect(
      parseEditDraft(
        serializeEditDraft(ON_WITH_OWN_PATTERN, HUMAN_CHOSE),
        HUMAN_CHOSE,
      )?.pattern,
    ).toBe("requirements_first");
  });

  test("brings the switch back from the draft", () => {
    expect(
      parseEditDraft(
        serializeEditDraft(ON_WITH_OWN_PATTERN, HUMAN_CHOSE),
        HUMAN_CHOSE,
      )?.factoryChooses,
    ).toBe(true);
  });
});

// 画面の入力が、保存でどの本文になるかの組み合わせ。入力は、保存した値から、画面の操作と同じ関数で動かす。
describe("saveRequest and the choice of the factory", () => {
  // ファクトリーが、要件から始める流れを選んだタスク(「ファクトリーに任せる」が入っている)。
  const FACTORY_DECIDED = FACTORY_CHOSE;
  // 人が、設計から始める流れを選んだタスク(切れている)。
  const HUMAN_DECIDED = HUMAN_CHOSE;
  // ファクトリーが、まだ選んでいないタスク(入っている)。
  const UNJUDGED = FACTORY;
  const send = (values: EditFormValues, baseline: EditFormValues) =>
    saveRequest(values, baseline, []);
  // 画面が見せる選びから、文書のチェックボックスを入れ替える。
  const clicked = (
    values: EditFormValues,
    picked: FlowPattern,
  ): EditFormValues => ({
    ...values,
    ...patternPickedFields(values.kind, picked),
  });
  // 「ファクトリーに任せる」を入れ替える。
  const switched = (
    values: EditFormValues,
    factoryChooses: boolean,
  ): EditFormValues => ({ ...values, factoryChooses });

  test("sends nothing for an item that the factory chose, left as it is", () => {
    expect(send(FACTORY_DECIDED, FACTORY_DECIDED)).toBeUndefined();
  });

  test("sends the pattern when the box is turned off for an item that the factory chose", () => {
    expect(send(switched(FACTORY_DECIDED, false), FACTORY_DECIDED)).toEqual({
      pattern: "requirements_first",
    });
  });

  test("sends the default pattern as null when the box is turned off for an unjudged item", () => {
    expect(send(switched(UNJUDGED, false), UNJUDGED)).toEqual({
      pattern: null,
    });
  });

  test("sends the pattern and turns the box off when a document box is clicked", () => {
    const values = clicked(FACTORY_DECIDED, "requirements_design_first");

    expect([values.factoryChooses, send(values, FACTORY_DECIDED)]).toEqual([
      false,
      { pattern: "requirements_design_first" },
    ]);
  });

  test("sends nothing when the box is turned off and on again", () => {
    expect(
      send(switched(switched(FACTORY_DECIDED, false), true), FACTORY_DECIDED),
    ).toBeUndefined();
  });

  test("sends the return to the factory, without the pattern, when the box is turned on for an item that a human chose", () => {
    expect(send(switched(HUMAN_DECIDED, true), HUMAN_DECIDED)).toEqual({
      returnPatternToFactory: true,
    });
  });

  test("sends the return to the factory when the box is turned on for an item whose judgement chose nothing", () => {
    const judgedUnchosen = { ...SAVED, factoryChooses: false };

    expect(send(switched(judgedUnchosen, true), judgedUnchosen)).toEqual({
      returnPatternToFactory: true,
    });
  });

  test("sends only the pattern when the box is turned on and a document box is clicked afterwards", () => {
    const values = clicked(switched(HUMAN_DECIDED, true), "requirements_first");

    expect(send(values, HUMAN_DECIDED)).toEqual({
      pattern: "requirements_first",
    });
  });

  test("sends no pattern for a title edit while the box is on", () => {
    expect(send({ ...FACTORY_DECIDED, title: "New" }, FACTORY_DECIDED)).toEqual(
      { title: "New" },
    );
  });

  test("sends the return and the title, but no pattern, for a title edit when the box is turned on for a human choice", () => {
    expect(
      send({ ...switched(HUMAN_DECIDED, true), title: "New" }, HUMAN_DECIDED),
    ).toEqual({ title: "New", returnPatternToFactory: true });
  });

  test("sends no pattern for a title edit of an item that a human chose", () => {
    expect(send({ ...HUMAN_DECIDED, title: "New" }, HUMAN_DECIDED)).toEqual({
      title: "New",
    });
  });

  test("does not send the pattern that the person had before the box was turned on again", () => {
    const own = clicked(switched(FACTORY_DECIDED, false), "design_first");

    expect(send(switched(own, true), FACTORY_DECIDED)).toBeUndefined();
  });
});

describe("patternPickedFields", () => {
  test("keeps the pattern that is not the default and turns the box off", () => {
    expect(patternPickedFields("feature", "design_first")).toEqual({
      pattern: "design_first",
      factoryChooses: false,
    });
  });

  test("keeps the default pattern as null and turns the box off", () => {
    expect(patternPickedFields("feature", "implementation")).toEqual({
      pattern: null,
      factoryChooses: false,
    });
  });
});

describe("the start time in the edit form", () => {
  const SET = "2026-12-24T17:00";
  const STARTS = { ...SAVED, startAfter: SET };

  test("sends the time that was set as a point in time", () => {
    expect(updateBody({ startAfter: SET }, SAVED)).toEqual({
      startAfter: new Date(2026, 11, 24, 17, 0).toISOString(),
    });
  });

  test("sends null when the time was removed", () => {
    expect(updateBody({ startAfter: "" }, STARTS)).toEqual({
      startAfter: null,
    });
  });

  test("is among the changed fields only when it changed", () => {
    expect(changedFields(STARTS, SAVED)).toEqual({ startAfter: SET });
    expect(changedFields(STARTS, STARTS)).toBeUndefined();
  });

  test("comes back from the draft after it was set", () => {
    const draft = serializeEditDraft(STARTS, SAVED) ?? null;

    expect(parseEditDraft(draft, SAVED)?.startAfter).toBe(SET);
  });

  test("comes back from the draft after it was removed", () => {
    const draft = serializeEditDraft(SAVED, STARTS) ?? null;

    expect(parseEditDraft(draft, STARTS)?.startAfter).toBe("");
  });

  test("is the saved time in a draft that did not change it", () => {
    const draft =
      serializeEditDraft({ ...STARTS, title: "New" }, STARTS) ?? null;

    expect(parseEditDraft(draft, STARTS)?.startAfter).toBe(SET);
  });

  test("follows the reloaded time when it was not touched", () => {
    expect(rebaseEditValues(SAVED, SAVED, STARTS, ALIVE).startAfter).toBe(SET);
  });

  test("keeps the time that the user set when the item is reloaded", () => {
    const later = { ...SAVED, startAfter: "2026-12-25T09:00" };

    expect(rebaseEditValues(later, SAVED, STARTS, ALIVE).startAfter).toBe(
      "2026-12-25T09:00",
    );
  });
});

describe("the recording choice in the edit form", () => {
  const RECORDED = { ...SAVED, recording: true };

  test("is among the changed fields only when it changed", () => {
    expect(changedFields(RECORDED, SAVED)).toEqual({ recording: true });
    expect(changedFields(RECORDED, RECORDED)).toBeUndefined();
  });

  test.each([
    ["on", RECORDED, SAVED, true],
    ["off", SAVED, RECORDED, false],
  ])("sends the choice turned %s", (_case, shown, saved, sent) => {
    expect(saveRequest(shown, saved, [])).toEqual({ recording: sent });
  });

  test.each([
    ["on", RECORDED, SAVED, true],
    ["off", SAVED, RECORDED, false],
  ])(
    "comes back from the draft after it was turned %s",
    (_case, shown, saved, expected) => {
      const draft = serializeEditDraft(shown, saved);

      expect(parseEditDraft(draft, saved)?.recording).toBe(expected);
    },
  );

  test("is the saved choice in a draft that did not change it", () => {
    const draft = serializeEditDraft({ ...RECORDED, title: "New" }, RECORDED);

    expect(parseEditDraft(draft, RECORDED)?.recording).toBe(true);
  });

  // 使うリポジトリが替わると欄は消えうるが、タスクの値には触れない。
  test("is not sent when only the repository that hides the field changed", () => {
    const saved = {
      ...RECORDED,
      productId: BLOG.id,
      repository: "acme/web",
    };

    expect(
      saveRequest({ ...saved, repository: "acme/api" }, saved, [BLOG]),
    ).toEqual({ repository: "acme/api" });
  });

  test("follows the reloaded choice when it was not touched", () => {
    expect(rebaseEditValues(SAVED, SAVED, RECORDED, ALIVE).recording).toBe(
      true,
    );
  });

  test("keeps the choice that the user turned on when the item is reloaded", () => {
    const reloaded = { ...SAVED, title: "Reloaded" };

    expect(rebaseEditValues(RECORDED, SAVED, reloaded, ALIVE).recording).toBe(
      true,
    );
  });
});

describe("preStartFields", () => {
  const DRAFT = { ...SAVED, startAfter: "2026-12-24T17:00", recording: true };

  test.each(["todo", "on_hold"] as const)(
    "keeps the input while the item is %s",
    (status) => {
      expect(preStartFields(DRAFT, SAVED, status)).toEqual({
        startAfter: "2026-12-24T17:00",
        recording: true,
      });
    },
  );

  test.each(["running", "in_review", "failed", "done"] as const)(
    "sends only the other fields of a draft left before the start when the item is %s",
    (status) => {
      const shown = {
        ...DRAFT,
        title: "New",
        ...preStartFields(DRAFT, SAVED, status),
      };

      expect(saveRequest(shown, SAVED, [])).toEqual({ title: "New" });
    },
  );
});
