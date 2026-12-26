import { describe, expect, test } from "bun:test";

import { createClient } from "@/cli/client";
import { CliError } from "@/cli/errors";
import {
  detail,
  fakeServer,
  json,
  product,
  summary,
} from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import {
  createItemResolver,
  isFullId,
  nameOf,
  RefFailure,
  resolveItems,
  resolveProduct,
} from "@/cli/resolve";

const BASE = "http://127.0.0.1:23500";

const FIRST = summary({
  id: "0192ce07-aaaa-7000-8000-000000000001",
  number: 16,
  title: "ログイン画面を直す",
});
const SECOND = summary({
  id: "0192ce07-bbbb-7000-8000-000000000002",
  number: 17,
});
const OLD = summary({
  id: "0192bbbb-0000-7000-8000-000000000003",
  number: 3,
  status: "done",
});

// 終わっていない2件と、終わった1件を返す偽のサーバーから、解く道具を作る。
// `hasMore` は、終わった項目の一覧が、新しい1000件で切れているか。
function resolverWith(hasMore = false) {
  const server = fakeServer({
    "GET /api/work-items/0192ce07-aaaa-7000-8000-0000000000ff": json(
      { error: "Not Found" },
      404,
    ),
    [`GET /api/work-items/${FIRST.id}`]: json(
      detail({ id: FIRST.id, number: 16, title: "ログイン画面を直す" }),
    ),
    [`GET /api/work-items/${OLD.id}`]: json(
      detail({ id: OLD.id, number: 3, title: "古い項目", status: "done" }),
    ),
    "GET /api/work-items": json({
      items: [FIRST, SECOND],
      doneCount: 1,
      doneCountByProduct: {},
    }),
    "GET /api/work-items/done?limit=1000": json({
      items: [OLD],
      hasMore,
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
    ["number as the screen shows it", "AFK-16"],
    ["number with the key in small letters", "afk-16"],
    ["id prefix", "0192ce07-aaaa"],
    ["id prefix without hyphens", "0192CE07AAAA"],
  ])("finds an unfinished item by its %s", async (_case, text) => {
    const { resolver } = resolverWith();

    expect<string>((await resolver.resolve(text)).id).toBe(FIRST.id);
  });

  test("gets the item of a full id directly without reading the lists", async () => {
    const { resolver, calls } = resolverWith();

    await resolver.resolve(FIRST.id.toUpperCase());

    expect(calls.map((call) => call.path)).toEqual([
      `/api/work-items/${FIRST.id}`,
    ]);
  });

  test("finds a finished item by its full id", async () => {
    const { resolver } = resolverWith();

    expect<string>((await resolver.resolve(OLD.id)).title).toBe("古い項目");
  });

  test("reports a full id that no item has", async () => {
    const { resolver } = resolverWith();

    const error = await errorOf(
      resolver.resolve("0192ce07-aaaa-7000-8000-0000000000ff"),
    );

    expect([error.message, error.hint?.includes("1000")]).toEqual([
      "ID 0192ce07-aaaa-7000-8000-0000000000ff の作業項目は見つかりません。",
      false,
    ]);
  });

  test("finds a finished item by its number", async () => {
    const { resolver } = resolverWith();

    expect<string>((await resolver.resolve("3")).id).toBe(OLD.id);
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

    expect<string>((await resolver.resolve("0192bbbb")).id).toBe(OLD.id);
  });

  test("reports an item that does not exist, with the way to list items", async () => {
    const { resolver } = resolverWith();

    const error = await errorOf(resolver.resolve("99"));

    expect([error.message, error.exitCode]).toEqual([
      "AFK-99 の作業項目は見つかりません。",
      1,
    ]);
  });

  test("says the item may be older than the newest finished items when the list was cut", async () => {
    const { resolver } = resolverWith(true);

    const error = await errorOf(resolver.resolve("99"));

    expect(error.hint).toContain(
      "終わった項目の新しい1000件より古いのかもしれません。完全な ID（UUID）で指してください。",
    );
  });

  test("does not mention the limit when the finished list was read to the end", async () => {
    const { resolver } = resolverWith(false);

    const error = await errorOf(resolver.resolve("99"));

    expect(error.hint).not.toContain("1000");
  });

  test("lists the candidates when an id prefix matches several items", async () => {
    const { resolver } = resolverWith();

    const error = await errorOf(resolver.resolve("0192ce07"));

    expect(error.hint).toContain(
      "AFK-16  0192ce07-aaaa-7000-8000-000000000001  ログイン画面を直す",
    );
  });

  test("exits with 1 when an id prefix matches several items", async () => {
    const { resolver } = resolverWith();

    const error = await errorOf(resolver.resolve("0192c"));

    expect([error.message, error.exitCode]).toEqual([
      "ID 0192c に当たる作業項目が2件あります。",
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

describe("resolveItems", () => {
  test("resolves each reference in the order given", async () => {
    const { resolver } = resolverWith();

    const items = await resolveItems(resolver, ["17", "16"]);

    expect(items.map((item) => item.number)).toEqual([17, 16]);
  });

  test("counts items that are named twice once", async () => {
    const { resolver } = resolverWith();

    const items = await resolveItems(resolver, [
      "16",
      "AFK-16",
      "0192ce07-aaaa",
    ]);

    expect(items.map((item) => item.number)).toEqual([16]);
  });

  test("throws the failure of a single reference as it is", async () => {
    const { resolver } = resolverWith();

    const error = await errorOf(resolveItems(resolver, ["99"]));

    expect(error.message).toBe("AFK-99 の作業項目は見つかりません。");
  });

  test("names each reference that cannot be resolved among several", async () => {
    const { resolver } = resolverWith();

    const error = await errorOf(resolveItems(resolver, ["16", "98", "99"]));

    expect([error.message, error.hint]).toEqual([
      "指定を解けない項目があるので何も変えていません。",
      [
        "98: AFK-98 の作業項目は見つかりません。",
        "99: AFK-99 の作業項目は見つかりません。",
        "一覧は afkctl list（終わった項目は afkctl list --done）で見られます。",
      ].join("\n"),
    ]);
  });

  test("exits with 1 when a reference cannot be found", async () => {
    const { resolver } = resolverWith();

    const error = await errorOf(resolveItems(resolver, ["16", "99"]));

    expect(error.exitCode).toBe(1);
  });

  test("exits with 2 when every reference is written wrongly", async () => {
    const { resolver } = resolverWith();

    const error = await errorOf(resolveItems(resolver, ["x", "y"]));

    expect(error.exitCode).toBe(2);
  });

  test("exits with 1 when only some references are written wrongly", async () => {
    const { resolver } = resolverWith();

    const error = await errorOf(resolveItems(resolver, ["x", "99"]));

    expect(error.exitCode).toBe(1);
  });

  test("removes control characters from a reference it names", async () => {
    const { resolver } = resolverWith();

    const error = await errorOf(resolveItems(resolver, ["99\u001b[2J", "98"]));

    expect(error.hint).toContain("99[2J: ");
  });

  test("does not hide a failure that is not an expected one", async () => {
    const resolver = {
      resolve: async () => {
        throw new TypeError("boom");
      },
    };

    const error = await resolveItems(resolver, ["1", "2"]).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(TypeError);
  });

  test("adds up a reference with no hint", async () => {
    const resolver = {
      resolve: async () => {
        throw new RefFailure("no hint here", 1);
      },
    };

    const error = await errorOf(resolveItems(resolver, ["1", "2"]));

    expect(error.hint).toBe("1: no hint here\n2: no hint here");
  });
});

describe("resolveItems when the server cannot be reached", () => {
  // つながらないサーバー。呼ばれた回数を数える。
  function deadServer() {
    let attempts = 0;
    const api = createClient(BASE, async () => {
      attempts += 1;
      throw new TypeError("connection refused");
    });
    return { resolver: createItemResolver(api), attempts: () => attempts };
  }

  test("reports the connection failure once, not once per reference", async () => {
    const { resolver } = deadServer();

    const error = await errorOf(resolveItems(resolver, ["1", "2", "3"]));

    expect([error.message, error.exitCode]).toEqual([
      `AFK Factory に接続できませんでした（${BASE}）。`,
      5,
    ]);
  });

  test("stops after the first failed request", async () => {
    const { resolver, attempts } = deadServer();
    const ids = [FIRST.id, SECOND.id, OLD.id];

    await errorOf(resolveItems(resolver, ids));

    expect(attempts()).toBe(1);
  });

  test("does not call an unexpected answer an item that cannot be resolved", async () => {
    const server = fakeServer({
      "GET /api/work-items": json({ error: "boom" }, 500),
    });
    const resolver = createItemResolver(createClient(BASE, server.transport));

    const error = await errorOf(resolveItems(resolver, ["1", "2"]));

    expect(error.message).toBe(
      "AFK Factory が想定外の応答を返しました（HTTP 500）。",
    );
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
    const title: string = "a\nb";

    expect(nameOf({ number: 16, title: toSafe(title) })).toBe("AFK-16 「a b」");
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
  const PRODUCTS = toSafe([STORE, BLOG]);

  test.each([
    ["name", "ストア", STORE],
    ["name in another case", "blog", BLOG],
    ["full id", BLOG.id, BLOG],
    ["id prefix", "0192ce07-2222-7000-8000-000000000002".slice(0, 36), BLOG],
  ])("finds a product by its %s", (_case, text, expected) => {
    expect(resolveProduct(PRODUCTS, text)).toEqual(toSafe(expected));
  });

  test("finds a product by the start of its id", () => {
    const products = toSafe([
      product({ id: "aaaaaaaa-0000-7000-8000-000000000001", name: "A" }),
      product({ id: "bbbbbbbb-0000-7000-8000-000000000002", name: "B" }),
    ]);

    expect<string>(resolveProduct(products, "bbbb").name).toBe("B");
  });

  test("reports a product that does not exist", () => {
    expect(() => resolveProduct(PRODUCTS, "なし")).toThrow(
      "プロダクト「なし」は見つかりません。",
    );
  });

  test("lists the products when an id prefix matches several", () => {
    expect(() => resolveProduct(PRODUCTS, "0192")).toThrow(
      "ID 0192 に当たるプロダクトが2件あります。",
    );
  });

  test("does not read a short text as an id prefix", () => {
    expect(() => resolveProduct(PRODUCTS, "01")).toThrow("見つかりません");
  });
});
