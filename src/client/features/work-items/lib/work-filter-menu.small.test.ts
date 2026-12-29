import { describe, expect, test } from "bun:test";

import { FILTER_FLAGS } from "@/client/features/work-items/lib/work-filter";
import {
  FILTER_MENU_FLAGS,
  filterFormTitle,
  filterMenuOf,
  filterPageTitle,
  offeredFlag,
} from "@/client/features/work-items/lib/work-filter-menu";

const PRODUCTS = [
  { id: "p-1", name: "ストア", repositories: ["acme/web", "acme/api"] },
];
const BASE = {
  view: "open",
  inProduct: false,
  products: PRODUCTS,
  filter: [],
} as const;

describe("filterMenuOf", () => {
  test("puts the day of registration first in the list", () => {
    expect(filterMenuOf(BASE)).toEqual({
      first: ["kind", "product", "status", "source", "caution", "created"],
      more: ["repository", "title", "documents", "cost"],
    });
  });

  test("puts the day of the end first in the history", () => {
    expect(filterMenuOf({ ...BASE, view: "history" })).toEqual({
      first: ["kind", "product", "status", "source", "caution", "finished"],
      more: ["repository", "title", "created", "documents", "cost"],
    });
  });

  test("does not offer the product on the page of a product", () => {
    expect(filterMenuOf({ ...BASE, inProduct: true }).first).not.toContain(
      "product",
    );
  });

  test("does not offer what has nothing to choose from", () => {
    const { first, more } = filterMenuOf({ ...BASE, products: [] });
    expect([...first, ...more]).not.toContainAnyValues([
      "product",
      "repository",
    ]);
  });

  test("keeps a condition that is chosen", () => {
    const { first } = filterMenuOf({
      ...BASE,
      inProduct: true,
      filter: [{ field: "product", values: ["p-1"] }],
    });
    expect(first).toContain("product");
  });
});

test("offers every yes-or-no condition", () => {
  expect(new Set<string>(FILTER_MENU_FLAGS)).toEqual(new Set(FILTER_FLAGS));
});

test.each([
  ["issue", true],
  ["routine", false],
] as const)("offers one side of %s", (field, expected) => {
  expect(offeredFlag(field)).toBe(expected);
});

test.each([
  ["root", "絞り込む"],
  ["more", "その他"],
  ["kind", "種別"],
  ["created-period", "登録日"],
  ["manage", "保存したフィルター"],
  ["issue", "条件"],
] as const)("titles the page %s", (page, expected) => {
  expect(filterPageTitle(page)).toBe(expected);
});

test.each([
  ["title", "タイトルで絞り込む"],
  ["finished-period", "終了日で絞り込む"],
  ["save", "フィルターを保存"],
  ["rename", "名前を変更"],
] as const)("titles the dialog of %s", (page, expected) => {
  expect(filterFormTitle(page)).toBe(expected);
});
