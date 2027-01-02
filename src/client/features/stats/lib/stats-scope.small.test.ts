import { describe, expect, test } from "bun:test";

import { TREND_METRIC_IDS } from "@/client/features/stats/lib/stats-chart";
import {
  factoryWideNote,
  isScoped,
  productOptions,
  readStatsScope,
  repositoryOptions,
  scopeChangeHandler,
  scopeOptionKey,
} from "@/client/features/stats/lib/stats-scope";
import { scopedMetricsQuery } from "@/server/presentation/schemas/metrics";

const STORE = "0199a6c0-0000-7000-8000-000000000001";
const GONE = "0199a6c0-0000-7000-8000-000000000009";
const PRODUCTS = [
  { id: STORE, name: "ストア", repositories: ["acme/web", "acme/api"] },
  {
    id: "0199a6c0-0000-7000-8000-000000000002",
    name: "ブログ",
    repositories: ["acme/web"],
  },
];

const labelsOf = (options: readonly { readonly label: string }[]) =>
  options.map(({ label }) => label);

describe("readStatsScope", () => {
  // API が断る値を選んだままにすると、数字が読めなくなる。API の定義と、同じ値を受けることを確かめる。
  test.each([
    ["product", STORE],
    ["product", "none"],
    ["product", "bogus"],
    ["product", ""],
    ["product", 7],
    ["repository", "acme/web"],
    ["repository", "a".repeat(200)],
    ["repository", "a".repeat(201)],
    ["repository", ""],
    ["repository", 7],
    ["repository", ["acme/web"]],
  ] as const)("keeps a %s only when the API takes it (%p)", (field, value) => {
    const isTaken = scopedMetricsQuery.safeParse({ [field]: value }).success;
    expect<unknown>(readStatsScope({ [field]: value })[field]).toBe(
      isTaken ? value : undefined,
    );
  });

  test("keeps one side when the other cannot be read", () => {
    expect(
      readStatsScope({ product: "bogus", repository: "acme/web" }),
    ).toEqual({ product: undefined, repository: "acme/web" });
  });

  test("keeps the keys so that the router drops the raw values", () => {
    expect(Object.keys(readStatsScope({}))).toEqual(["product", "repository"]);
  });
});

describe("isScoped", () => {
  test.each([
    [{}, false],
    [{ product: undefined, repository: undefined }, false],
    [{ product: "none" }, true],
    [{ repository: "acme/web" }, true],
  ])("%j is %p", (scope, expected) => {
    expect(isScoped(scope)).toBe(expected);
  });
});

describe("factoryWideNote", () => {
  test("marks only the numbers that cannot be narrowed", () => {
    expect(
      TREND_METRIC_IDS.filter(
        (id) => factoryWideNote(id, { product: "none" }) !== undefined,
      ),
    ).toEqual(["internalErrors", "unexpectedStops"]);
  });

  test("marks nothing while the numbers are of the whole factory", () => {
    expect(
      TREND_METRIC_IDS.filter((id) => factoryWideNote(id, {}) !== undefined),
    ).toEqual([]);
  });
});

describe("productOptions", () => {
  test("lists the products as they come, with the undecided last", () => {
    expect(labelsOf(productOptions(PRODUCTS, STORE))).toEqual([
      "すべてのプロダクト",
      "ストア",
      "ブログ",
      "未定",
    ]);
  });

  test("keeps a deleted product that is chosen", () => {
    expect(productOptions(PRODUCTS, GONE)).toContainEqual({
      value: GONE,
      label: "削除したプロダクト",
    });
  });

  test("does not call a product deleted when the list was never read", () => {
    expect(labelsOf(productOptions(undefined, GONE))).toEqual([
      "すべてのプロダクト",
      "名前を読めないプロダクト",
      "未定",
    ]);
  });

  test("does not repeat the undecided when it is chosen", () => {
    expect(labelsOf(productOptions([], "none"))).toEqual([
      "すべてのプロダクト",
      "未定",
    ]);
  });

  test.each([[undefined], [[]]])(
    "has nothing to offer without products or a choice (%j)",
    (products) => {
      expect(productOptions(products, undefined)).toEqual([]);
    },
  );
});

describe("repositoryOptions", () => {
  test("merges the registered and the recorded ones in the order of names", () => {
    expect(
      labelsOf(
        repositoryOptions(PRODUCTS, ["acme/old", "acme/web"], undefined),
      ),
    ).toEqual(["すべてのリポジトリ", "acme/api", "acme/old", "acme/web"]);
  });

  test("offers the registered and the chosen ones when the records are not read", () => {
    expect(
      labelsOf(repositoryOptions(PRODUCTS, undefined, "acme/gone")),
    ).toEqual(["すべてのリポジトリ", "acme/api", "acme/gone", "acme/web"]);
  });

  test("has nothing to offer without repositories or a choice", () => {
    expect(repositoryOptions(undefined, undefined, undefined)).toEqual([]);
  });
});

describe("scopeOptionKey", () => {
  test("does not mix up a repository named like the key of all", () => {
    expect(scopeOptionKey("all")).not.toBe(scopeOptionKey(undefined));
  });
});

describe("scopeChangeHandler", () => {
  test("passes the value of the option, and nothing for an unknown key", () => {
    const seen: (string | undefined)[] = [];
    const change = scopeChangeHandler(
      repositoryOptions([], ["a/b"], undefined),
      (value) => seen.push(value),
    );
    change(scopeOptionKey("a/b"));
    change(scopeOptionKey(undefined));
    change("bogus");
    expect(seen).toEqual(["a/b", undefined]);
  });
});
