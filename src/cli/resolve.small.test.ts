import { describe, expect, test } from "bun:test";

import { createClient } from "@/cli/client";
import { CliError } from "@/cli/errors";
import { fakeServer, json, product, summary } from "@/cli/fakes.test-support";
import {
  createItemResolver,
  isFullId,
  nameOf,
  resolveProduct,
} from "@/cli/resolve";

const BASE = "http://127.0.0.1:23500";

const FIRST = summary({
  id: "0192ce07-aaaa-7000-8000-000000000001",
  number: 16,
  title: "ログイン画面を直す",
});
const SECOND = summary({
  id: "0192ce07-aaaa-7000-8000-000000000002",
  number: 17,
});
const OLD = summary({
  id: "0192bbbb-0000-7000-8000-000000000003",
  number: 3,
  status: "done",
});

// 未完了の2件と、終わった1件を返す偽のサーバーから、解く道具を作る。
function resolverWith() {
  const server = fakeServer({
    "GET /api/work-items": json({
      items: [FIRST, SECOND],
      doneCount: 1,
      doneCountByProduct: {},
    }),
    "GET /api/work-items/done?limit=1000": json({
      items: [OLD],
      hasMore: false,
    }),
  });
  const api = createClient(BASE, server.transport);
  return { resolver: createItemResolver(api), calls: server.calls };
}

// 失敗した約束の CliError を返す。
async function errorOf(promise: Promise<unknown>): Promise<CliError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CliError) return error;
  }
  throw new Error("expected a CliError");
}

describe("createItemResolver", () => {
  test.each([
    ["number", "16"],
    ["number with a hash", "#16"],
    ["id prefix", "0192ce07-aaaa-7000-8000-000000000001"],
    ["id prefix without hyphens", "0192CE07AAAA70008000000000000001"],
  ])("finds an unfinished item by its %s", async (_case, text) => {
    const { resolver } = resolverWith();

    expect((await resolver.resolve(text)).id).toBe(FIRST.id);
  });

  test("finds a finished item by its number", async () => {
    const { resolver } = resolverWith();

    expect((await resolver.resolve("3")).id).toBe(OLD.id);
  });

  test("does not read the finished items when the number is unfinished", async () => {
    const { resolver, calls } = resolverWith();

    await resolver.resolve("16");

    expect(calls.map((call) => call.path)).toEqual(["/api/work-items"]);
  });

  test("reads each list only once across several lookups", async () => {
    const { resolver, calls } = resolverWith();

    await resolver.resolve("3");
    await resolver.resolve("3");

    expect(calls).toHaveLength(2);
  });

  test("looks at the finished items too for an id prefix", async () => {
    const { resolver } = resolverWith();

    expect((await resolver.resolve("0192bbbb")).id).toBe(OLD.id);
  });

  test("reports an item that does not exist, with the way to list items", async () => {
    const { resolver } = resolverWith();

    const error = await errorOf(resolver.resolve("99"));

    expect([error.message, error.exitCode]).toEqual([
      "番号 99 の作業項目は見つかりません。",
      1,
    ]);
  });

  test("lists the candidates when an id prefix matches several items", async () => {
    const { resolver } = resolverWith();

    const error = await errorOf(resolver.resolve("0192ce07"));

    expect(error.hint).toContain(
      "#16  0192ce07-aaaa-7000-8000-000000000001  ログイン画面を直す",
    );
  });

  test("exits with 1 when an id prefix matches several items", async () => {
    const { resolver } = resolverWith();

    const error = await errorOf(resolver.resolve("0192c"));

    expect([error.message, error.exitCode]).toEqual([
      "ID 0192c に当たる作業項目が 2 件あります。",
      1,
    ]);
  });

  test.each([
    ["too short for an id prefix", "ab"],
    ["not an id", "login"],
    ["empty", ""],
  ])("rejects a reference that is %s as a usage error", async (_case, text) => {
    const { resolver } = resolverWith();

    const error = await errorOf(resolver.resolve(text));

    expect(error.exitCode).toBe(2);
  });
});

describe("isFullId", () => {
  test.each([
    ["a UUID", "0192ce07-aaaa-7000-8000-000000000001", true],
    ["an upper-case UUID", "0192CE07-AAAA-7000-8000-000000000001", true],
    ["a prefix", "0192ce07", false],
    ["a number", "16", false],
  ])("tells %s", (_case, text, expected) => {
    expect(isFullId(text)).toBe(expected);
  });
});

describe("nameOf", () => {
  test("writes the number and the title on one line", () => {
    expect(nameOf({ number: 16, title: "a\nb" })).toBe("#16 「a b」");
  });
});

describe("resolveProduct", () => {
  const STORE = product({
    id: "0192ce07-2222-7000-8000-000000000001",
    name: "ストア",
  });
  const BLOG = product({
    id: "0192ce07-2222-7000-8000-000000000002",
    name: "Blog",
  });
  const PRODUCTS = [STORE, BLOG];

  test.each([
    ["name", "ストア", STORE],
    ["name in another case", "blog", BLOG],
    ["full id", BLOG.id, BLOG],
    ["id prefix", "0192ce07-2222-7000-8000-000000000002".slice(0, 36), BLOG],
  ])("finds a product by its %s", (_case, text, expected) => {
    expect(resolveProduct(PRODUCTS, text)).toBe(expected);
  });

  test("finds a product by the start of its id", () => {
    const products = [
      product({ id: "aaaaaaaa-0000-7000-8000-000000000001", name: "A" }),
      product({ id: "bbbbbbbb-0000-7000-8000-000000000002", name: "B" }),
    ];

    expect(resolveProduct(products, "bbbb").name).toBe("B");
  });

  test("reports a product that does not exist", () => {
    expect(() => resolveProduct(PRODUCTS, "なし")).toThrow(
      "プロダクト「なし」は見つかりません。",
    );
  });

  test("lists the products when an id prefix matches several", () => {
    expect(() => resolveProduct(PRODUCTS, "0192")).toThrow(
      "ID 0192 に当たるプロダクトが 2 件あります。",
    );
  });

  test("does not read a short text as an id prefix", () => {
    expect(() => resolveProduct(PRODUCTS, "01")).toThrow("見つかりません");
  });
});
