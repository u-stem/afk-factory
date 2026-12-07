import { describe, expect, test } from "bun:test";

import {
  createLastGoodLoader,
  createReloadSafeLoader,
} from "@/client/lib/last-good-loader";

const BLOG = { id: "0190-blog", name: "ブログ" };
const STORE = { id: "0190-store", name: "ストア" };

// 渡した順に結果を返す読み方。`undefined` の番では、読めずに投げる。
function readsInTurn<T extends object>(results: readonly (T | undefined)[]) {
  let turn = 0;
  return async () => {
    const result = results[turn];
    turn += 1;
    if (result === undefined) throw new Error("Failed to load: 500");
    return result;
  };
}

describe("createLastGoodLoader", () => {
  test("returns the value it read", async () => {
    const load = createLastGoodLoader(readsInTurn([BLOG]));

    const { value } = await load();

    expect(value).toBe(BLOG);
  });

  test("is not stale when the read succeeds", async () => {
    const load = createLastGoodLoader(readsInTurn([BLOG]));

    const { stale } = await load();

    expect(stale).toBe(false);
  });

  test("keeps the last value when a later read fails", async () => {
    const load = createLastGoodLoader(readsInTurn([BLOG, undefined]));
    await load();

    const { value } = await load();

    expect(value).toBe(BLOG);
  });

  test("is stale when it answers with the last value", async () => {
    const load = createLastGoodLoader(readsInTurn([BLOG, undefined]));
    await load();

    const { stale } = await load();

    expect(stale).toBe(true);
  });

  test("returns null when nothing has been read yet", async () => {
    const load = createLastGoodLoader(readsInTurn([undefined]));

    const { value } = await load();

    expect(value).toBeNull();
  });

  test("is not stale when there is no last value to show", async () => {
    const load = createLastGoodLoader(readsInTurn([undefined]));

    const { stale } = await load();

    expect(stale).toBe(false);
  });

  test("is fresh again after a failed read is followed by a good one", async () => {
    const load = createLastGoodLoader(readsInTurn([BLOG, undefined, STORE]));
    await load();
    await load();

    const { stale } = await load();

    expect(stale).toBe(false);
  });
});

// 読めなかったときの失敗の文を返す。読めたときは、読めたことを返す。
async function failureOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "read";
  } catch (error) {
    return error instanceof Error ? error.message : "unknown";
  }
}

type Report = { routeId: string; stale: boolean };

// 読み方と、報告の記録を組にして作る。入力は、項目の ID の代わりの文字列。
function reloadSafe(results: readonly (typeof BLOG | undefined)[]) {
  const reports: Report[] = [];
  const turns = readsInTurn(results);
  const load = createReloadSafeLoader({
    read: (_id: string) => turns(),
    keyOf: (id) => id,
    report: (routeId, stale) => reports.push({ routeId, stale }),
  });
  return { load, reports };
}

const ENTER = { cause: "enter", route: { id: "item" } } as const;
const STAY = { cause: "stay", route: { id: "item" } } as const;

describe("createReloadSafeLoader", () => {
  test("returns the value it read", async () => {
    const { load } = reloadSafe([BLOG]);

    expect(await load("a", ENTER)).toBe(BLOG);
  });

  test("reports a good read as fresh", async () => {
    const { load, reports } = reloadSafe([BLOG]);
    await load("a", ENTER);

    expect(reports).toEqual([{ routeId: "item", stale: false }]);
  });

  test("answers a failed reload with the last value", async () => {
    const { load } = reloadSafe([BLOG, undefined]);
    await load("a", ENTER);

    expect(await load("a", STAY)).toBe(BLOG);
  });

  test("reports the fallback as stale", async () => {
    const { load, reports } = reloadSafe([BLOG, undefined]);
    await load("a", ENTER);
    await load("a", STAY);

    expect(reports.at(-1)).toEqual({ routeId: "item", stale: true });
  });

  test("reports fresh again when a later reload succeeds", async () => {
    const { load, reports } = reloadSafe([BLOG, undefined, STORE]);
    await load("a", ENTER);
    await load("a", STAY);
    await load("a", STAY);

    expect(reports.at(-1)).toEqual({ routeId: "item", stale: false });
  });

  test("throws when the first load of a screen fails", async () => {
    const { load } = reloadSafe([undefined]);

    expect(await failureOf(load("a", ENTER))).toBe("Failed to load: 500");
  });

  test("throws on a failed first load even if an earlier visit read a value", async () => {
    // 前に見たときの値で、新しく開いた画面を埋めない。古い値が、新しい読み込みの結果に見えるため。
    const { load } = reloadSafe([BLOG, undefined]);
    await load("a", ENTER);

    expect(await failureOf(load("a", ENTER))).toBe("Failed to load: 500");
  });

  test("throws on a failed reload after a failed first load", async () => {
    const { load } = reloadSafe([BLOG, undefined, undefined]);
    await load("a", ENTER);
    await load("a", ENTER).catch(() => undefined);

    expect(await failureOf(load("a", STAY))).toBe("Failed to load: 500");
  });

  test("throws when the failed reload is for another key than the last value", async () => {
    const { load } = reloadSafe([BLOG, undefined]);
    await load("a", ENTER);

    expect(await failureOf(load("b", STAY))).toBe("Failed to load: 500");
  });

  test("reports a thrown failure as fresh", async () => {
    // 古い値を出していないので、「前に読めた内容を出している」とは言わない。
    const { load, reports } = reloadSafe([undefined]);
    await load("a", ENTER).catch(() => undefined);

    expect(reports).toEqual([{ routeId: "item", stale: false }]);
  });

  test("does not remember a value a preload read", async () => {
    const { load } = reloadSafe([BLOG, undefined]);
    await load("a", { cause: "preload", route: { id: "item" } });

    expect(await failureOf(load("a", STAY))).toBe("Failed to load: 500");
  });

  test("does not fall back to a value for a missing item", async () => {
    // 項目がない(undefined)ことは、読めた答えであって、通信の失敗ではない。覚えて、次の失敗で出さない。
    let turn = 0;
    const load = createReloadSafeLoader({
      read: async (_id: string) => {
        turn += 1;
        if (turn === 1) return BLOG;
        if (turn === 2) return undefined;
        throw new Error("Failed to load: 500");
      },
      keyOf: (id) => id,
      report: () => undefined,
    });
    await load("a", ENTER);
    await load("a", STAY);

    expect(await failureOf(load("a", STAY))).toBe("Failed to load: 500");
  });
});
