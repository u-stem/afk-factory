import { describe, expect, test } from "bun:test";

import type {
  ApiFieldError,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import { undecideDeletedProduct } from "@/client/features/work-items/lib/work-item-product";
import {
  issueRepositoryIn,
  locksPlacement,
  placementLockedNote,
  productsForPullRequest,
  resolveRepositoryChoice,
  showsRepositoryField,
  undecideRemovedRepository,
  usedRepository,
  usedRepositoryAfterEdit,
} from "@/client/features/work-items/lib/work-item-repository";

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

describe("showsRepositoryField", () => {
  test.each<[string, string | null | undefined, boolean]>([
    ["two repositories", BLOG.id, true],
    ["one repository", NOTES.id, false],
    ["undecided", null, false],
    ["not chosen", undefined, false],
    ["missing product", "product-gone", false],
  ])("decides whether to show the field (%s)", (_case, productId, expected) => {
    expect(showsRepositoryField(productId, PRODUCTS)).toBe(expected);
  });
});

describe("resolveRepositoryChoice", () => {
  test.each<[string, string | null | undefined, string | null, string | null]>([
    ["chosen in the product", "acme/web", BLOG.id, "acme/web"],
    ["chosen in another product", "acme/notes", BLOG.id, null],
    ["not chosen", undefined, BLOG.id, null],
    ["chose none", null, BLOG.id, null],
    ["undecided product", "acme/web", null, null],
  ])(
    "decides the repository to send (%s)",
    (_case, choice, productId, expected) => {
      expect(resolveRepositoryChoice(choice, productId, PRODUCTS)).toBe(
        expected,
      );
    },
  );
});

describe("usedRepository", () => {
  test("uses the repository that was chosen", () => {
    expect(usedRepository(BLOG.id, "acme/web", PRODUCTS)).toBe("acme/web");
  });

  test("uses the only repository of the product when none was chosen", () => {
    expect(usedRepository(NOTES.id, null, PRODUCTS)).toBe("acme/notes");
  });

  test("stays undecided with several repositories and no choice", () => {
    expect(usedRepository(BLOG.id, null, PRODUCTS)).toBeNull();
  });

  test("stays undecided without a repository in the product", () => {
    expect(
      usedRepository("empty", null, [
        { id: "empty", name: "空", repositories: [] },
      ]),
    ).toBeNull();
  });

  test("stays undecided for an undecided product", () => {
    expect(usedRepository(null, null, PRODUCTS)).toBeNull();
  });
});

describe("usedRepositoryAfterEdit", () => {
  const LOST = { productId: NOTES.id, repository: null };

  test("stays undecided for an item whose repository was removed, even with one repository left", () => {
    expect(usedRepositoryAfterEdit(NOTES.id, null, LOST, PRODUCTS)).toBeNull();
  });

  test("uses the repository chosen again for that item", () => {
    expect(
      usedRepositoryAfterEdit(NOTES.id, "acme/notes", LOST, PRODUCTS),
    ).toBe("acme/notes");
  });

  test("uses the only repository after the product was changed", () => {
    expect(
      usedRepositoryAfterEdit(
        NOTES.id,
        null,
        { productId: null, repository: null },
        PRODUCTS,
      ),
    ).toBe("acme/notes");
  });

  test("stays undecided after the choice of an item was cleared", () => {
    expect(
      usedRepositoryAfterEdit(
        BLOG.id,
        null,
        { productId: BLOG.id, repository: "acme/web" },
        PRODUCTS,
      ),
    ).toBeNull();
  });
});

describe("undecideRemovedRepository", () => {
  test("chooses none after the repository was removed", () => {
    const removed: ApiFieldError[] = [
      { field: "repository", code: "invalid_value" },
    ];

    expect(
      undecideRemovedRepository({ title: "a", repository: "acme/web" }, removed)
        .repository,
    ).toBeNull();
  });

  test.each<[string, readonly ApiFieldError[]]>([
    ["no error", []],
    ["error on another field", [{ field: "productId", code: "invalid_value" }]],
    ["locked repository", [{ field: "repository", code: "locked" }]],
  ])(
    "returns the same values without a removed repository (%s)",
    (_case, errors) => {
      const values = { title: "a", repository: "acme/web" };

      expect(undecideRemovedRepository(values, errors)).toBe(values);
    },
  );

  test("keeps the product and the repository of the draft after a locked error", () => {
    const locked: ApiFieldError[] = [
      { field: "productId", code: "locked" },
      { field: "repository", code: "locked" },
    ];
    const values = {
      title: "a",
      productId: "product-blog",
      repository: "acme/web",
    };

    expect(
      undecideRemovedRepository(undecideDeletedProduct(values, locked), locked),
    ).toBe(values);
  });
});

describe("showsRepositoryField for an item that needs a choice", () => {
  test.each<[string, string | null, boolean]>([
    ["one repository", NOTES.id, true],
    ["two repositories", BLOG.id, true],
    ["no repository", "product-gone", false],
  ])("decides whether to show the field (%s)", (_case, productId, expected) => {
    expect(showsRepositoryField(productId, PRODUCTS, true)).toBe(expected);
  });
});

describe("locksPlacement", () => {
  test.each<[string, WorkItemStatus, boolean, boolean]>([
    ["todo", "todo", false, false],
    ["on hold", "on_hold", false, false],
    ["running", "running", false, true],
    ["paused", "paused", false, true],
    ["awaiting input", "awaiting_input", false, true],
    ["in review", "in_review", false, true],
    ["reported", "reported", false, false],
    ["failed", "failed", false, false],
    ["done", "done", false, false],
    ["canceled from failed or a closed PR", "canceled", false, false],
    ["canceled while running or paused", "canceled", true, true],
  ])(
    "decides whether the item keeps its place (%s)",
    (_case, status, canceledMidRun, expected) => {
      expect(locksPlacement(status, canceledMidRun)).toBe(expected);
    },
  );
});

describe("placementLockedNote", () => {
  test.each<[string, WorkItemStatus, string]>([
    [
      "canceled",
      "canceled",
      "中止を元に戻すと続きから進むので、プロダクトとリポジトリを変えられません。",
    ],
    [
      "paused",
      "paused",
      "進行中、一時停止、入力待ち、確認待ちの間はプロダクトとリポジトリを変えられません。",
    ],
  ])("tells why the place is kept (%s)", (_case, status, expected) => {
    expect(placementLockedNote(status)).toBe(expected);
  });
});

describe("issueRepositoryIn", () => {
  test("returns the repository that the product registered", () => {
    expect(issueRepositoryIn(BLOG.id, "acme/web", PRODUCTS)).toBe("acme/web");
  });

  test("returns the spelling of the product when the names differ in case", () => {
    expect(issueRepositoryIn(BLOG.id, "Acme/WEB", PRODUCTS)).toBe("acme/web");
  });

  test("returns null for a repository that the product does not have", () => {
    expect(issueRepositoryIn(BLOG.id, "acme/other", PRODUCTS)).toBeNull();
  });

  test("returns null for a product with one repository", () => {
    expect(issueRepositoryIn(NOTES.id, "acme/notes", PRODUCTS)).toBeNull();
  });

  test("returns null when no product is chosen", () => {
    expect(issueRepositoryIn(null, "acme/web", PRODUCTS)).toBeNull();
  });
});

describe("productsForPullRequest", () => {
  test("keeps only the products that registered the repository of the pull request", () => {
    expect(
      productsForPullRequest(PRODUCTS, "acme/web").map(({ id }) => id),
    ).toEqual([BLOG.id]);
  });

  test("narrows the repositories of a product to that one", () => {
    expect(
      productsForPullRequest(PRODUCTS, "acme/web")[0]?.repositories,
    ).toEqual(["acme/web"]);
  });

  test("ignores the case, as GitHub does, and keeps the name that the product registered", () => {
    expect(
      productsForPullRequest(PRODUCTS, "ACME/Web")[0]?.repositories,
    ).toEqual(["acme/web"]);
  });

  test("offers no product when none registered the repository", () => {
    expect(productsForPullRequest(PRODUCTS, "acme/other")).toEqual([]);
  });
});
