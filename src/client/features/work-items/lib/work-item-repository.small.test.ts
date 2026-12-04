import { describe, expect, test } from "bun:test";

import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import { toFormErrors } from "@/client/features/work-items/lib/form-errors";
import {
  locksPlacement,
  resolveRepositoryChoice,
  showsRepositoryField,
  undecideRemovedRepository,
} from "@/client/features/work-items/lib/work-item-repository";
import { NO_ERRORS } from "@/client/lib/form-errors";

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

describe("undecideRemovedRepository", () => {
  test("chooses none after the repository was removed", () => {
    const removed = toFormErrors([
      { field: "repository", code: "invalid_value" },
    ]);

    expect(
      undecideRemovedRepository({ title: "a", repository: "acme/web" }, removed)
        .repository,
    ).toBeNull();
  });

  test.each([
    ["no error", NO_ERRORS],
    [
      "error on another field",
      toFormErrors([{ field: "productId", code: "invalid_value" }]),
    ],
  ])(
    "returns the same values without a repository error (%s)",
    (_case, errors) => {
      const values = { title: "a", repository: "acme/web" };

      expect(undecideRemovedRepository(values, errors)).toBe(values);
    },
  );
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
  test.each<[string, WorkItemStatus, boolean]>([
    ["todo", "todo", false],
    ["running", "running", true],
    ["paused", "paused", true],
    ["in review", "in_review", true],
    ["failed", "failed", false],
    ["done", "done", false],
    ["canceled", "canceled", false],
  ])(
    "decides whether the item keeps its place (%s)",
    (_case, status, expected) => {
      expect(locksPlacement(status)).toBe(expected);
    },
  );
});
