import { describe, expect, test } from "bun:test";

import {
  createLastGoodLoader,
  createReloadSafeLoader,
} from "@/client/lib/last-good-loader";
import { RequestFailure } from "@/client/lib/request-failure";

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

type Row = { id: string; name: string };

// 読み方を、入力ごとの結果の列で決める。`"fail"` の番では、要求の失敗を投げる。`"missing"` は、ない項目の答え(null)。
function reloadSafe(
  results: readonly (Row | "fail" | "missing" | Error)[],
  options: { missing?: boolean } = {},
) {
  const reports: Report[] = [];
  let turn = 0;
  const load = createReloadSafeLoader({
    read: async (_key: string): Promise<Row | null> => {
      const result = results[turn];
      turn += 1;
      if (result === "fail") throw new RequestFailure("Failed to load: 500");
      if (result instanceof Error) throw result;
      if (result === "missing" || result === undefined) return null;
      return result;
    },
    keyOf: (key) => key,
    ...(options.missing === false
      ? {}
      : { isMissing: (value: Row | null) => value === null }),
    report: (routeId, stale) => reports.push({ routeId, stale }),
  });
  return { load, reports };
}

const A = { id: "a", name: "ブログ" };
const B = { id: "b", name: "ストア" };
const ENTER = { cause: "enter", route: { id: "item" } } as const;
const STAY = { cause: "stay", route: { id: "item" } } as const;
const PRELOAD = { cause: "preload", route: { id: "item" } } as const;

describe("createReloadSafeLoader", () => {
  test("returns the value it read", async () => {
    const { load } = reloadSafe([A]);

    expect(await load("a", ENTER)).toBe(A);
  });

  test("reports a good read as fresh", async () => {
    const { load, reports } = reloadSafe([A]);
    await load("a", ENTER);

    expect(reports).toEqual([{ routeId: "item", stale: false }]);
  });

  test("answers a failed reload with the last value", async () => {
    const { load } = reloadSafe([A, "fail"]);
    await load("a", ENTER);

    expect(await load("a", STAY)).toBe(A);
  });

  test("reports the fallback as stale", async () => {
    const { load, reports } = reloadSafe([A, "fail"]);
    await load("a", ENTER);
    await load("a", STAY);

    expect(reports.at(-1)).toEqual({ routeId: "item", stale: true });
  });

  test("reports fresh again when a later reload succeeds", async () => {
    const { load, reports } = reloadSafe([A, "fail", B]);
    await load("a", ENTER);
    await load("a", STAY);
    await load("a", STAY);

    expect(reports.at(-1)).toEqual({ routeId: "item", stale: false });
  });

  test("throws when the first load of a screen fails", async () => {
    const { load } = reloadSafe(["fail"]);

    expect(await failureOf(load("a", ENTER))).toBe("Failed to load: 500");
  });

  test("throws on a failed entry even if an earlier visit read a value", async () => {
    // 前に見たときの値で、新しく開いた画面を埋めない。
    const { load } = reloadSafe([A, "fail"]);
    await load("a", ENTER);

    expect(await failureOf(load("a", ENTER))).toBe("Failed to load: 500");
  });

  test("throws when the failed reload is for another key than the last value", async () => {
    const { load } = reloadSafe([A, "fail"]);
    await load("a", ENTER);

    expect(await failureOf(load("b", STAY))).toBe("Failed to load: 500");
  });

  test("throws when a stay to another key fails and then a stay back fails", async () => {
    // ルーターは、同じルートの前の一致があれば、パラメーターが違っても `stay` にする。
    // a を出す → b へ移って失敗(エラーの画面)→ a へ戻って失敗。a の古い値を、エラーの画面の代わりに出さない。
    const { load } = reloadSafe([A, "fail", "fail"]);
    await load("a", STAY);
    await load("b", STAY).catch(() => undefined);

    expect(await failureOf(load("a", STAY))).toBe("Failed to load: 500");
  });

  test("throws on a failed reload after a failed entry", async () => {
    const { load } = reloadSafe([A, "fail", "fail"]);
    await load("a", ENTER);
    await load("a", ENTER).catch(() => undefined);

    expect(await failureOf(load("a", STAY))).toBe("Failed to load: 500");
  });

  test("reports a thrown failure as fresh", async () => {
    // 古い値を出していないので、「前に読めた内容を出している」とは言わない。
    const { load, reports } = reloadSafe(["fail"]);
    await load("a", ENTER).catch(() => undefined);

    expect(reports).toEqual([{ routeId: "item", stale: false }]);
  });

  test.each([
    ["a parse error", new SyntaxError("Unexpected token")],
    ["an unexpected exception", new TypeError("x is undefined")],
  ])("does not hide %s behind the last value", async (_case, error) => {
    const { load } = reloadSafe([A, error]);
    await load("a", ENTER);

    expect(await failureOf(load("a", STAY))).toBe(error.message);
  });

  test("reports nothing for a preload", async () => {
    const { load, reports } = reloadSafe([A]);
    await load("a", PRELOAD);

    expect(reports).toEqual([]);
  });

  test("reports nothing for a failed preload", async () => {
    const { load, reports } = reloadSafe(["fail"]);
    await load("a", PRELOAD).catch(() => undefined);

    expect(reports).toEqual([]);
  });

  test("does not remember a value a preload read", async () => {
    const { load } = reloadSafe([A, "fail"]);
    await load("a", PRELOAD);

    expect(await failureOf(load("a", STAY))).toBe("Failed to load: 500");
  });

  test("does not let a preload push out a reload that is still running", async () => {
    // 先読みは、画面を出している読み直しの「最新」を奪わない。
    const first = deferred<Row | null>();
    const reports: Report[] = [];
    let turn = 0;
    const load = createReloadSafeLoader({
      read: (_key: string) => {
        turn += 1;
        return turn === 1 ? first.promise : Promise.resolve(B);
      },
      keyOf: (key) => key,
      report: (routeId, stale) => reports.push({ routeId, stale }),
    });
    const reload = load("a", STAY);
    await load("b", PRELOAD);
    first.resolve(A);
    await reload;

    expect(reports).toEqual([{ routeId: "item", stale: false }]);
  });

  describe("a missing item", () => {
    test("is returned as it is", async () => {
      const { load } = reloadSafe(["missing"]);

      expect(await load("a", ENTER)).toBeNull();
    });

    test("is not remembered, so a later failure throws", async () => {
      const { load } = reloadSafe([A, "missing", "fail"]);
      await load("a", ENTER);
      await load("a", STAY);

      expect(await failureOf(load("a", STAY))).toBe("Failed to load: 500");
    });

    test("is remembered when the loader has no way to tell", async () => {
      const { load } = reloadSafe(["missing", "fail"], { missing: false });
      await load("a", ENTER);

      expect(await load("a", STAY)).toBeNull();
    });
  });

  describe("overlapping loads", () => {
    test("a slow reload that finishes late does not replace what a newer screen loaded", async () => {
      // a の読み直しが遅れ、b を読み終えた後に a が返る。b の次の失敗で、b の値を出す。
      const slow = deferred<Row | null>();
      let turn = 0;
      const load = createReloadSafeLoader({
        read: (_key: string): Promise<Row | null> => {
          turn += 1;
          if (turn === 1) return slow.promise;
          if (turn === 2) return Promise.resolve(B);
          return Promise.reject(new RequestFailure("Failed to load: 500"));
        },
        keyOf: (key) => key,
        report: () => undefined,
      });
      const first = load("a", STAY);
      await load("b", STAY);
      slow.resolve(A);
      await first;

      expect(await load("b", STAY)).toBe(B);
    });

    test("an older reload of the same key does not replace a newer value", async () => {
      const older = deferred<Row | null>();
      let turn = 0;
      const load = createReloadSafeLoader({
        read: (_key: string): Promise<Row | null> => {
          turn += 1;
          if (turn === 1) return older.promise;
          if (turn === 2) return Promise.resolve(B);
          return Promise.reject(new RequestFailure("Failed to load: 500"));
        },
        keyOf: (key) => key,
        report: () => undefined,
      });
      const first = load("a", STAY);
      await load("a", STAY);
      older.resolve(A);
      await first;

      expect(await load("a", STAY)).toBe(B);
    });

    test("a late reload does not report over the newer one", async () => {
      const slow = deferred<Row | null>();
      const reports: Report[] = [];
      let turn = 0;
      const load = createReloadSafeLoader({
        read: (_key: string): Promise<Row | null> => {
          turn += 1;
          return turn === 1 ? slow.promise : Promise.resolve(B);
        },
        keyOf: (key) => key,
        report: (routeId, stale) => reports.push({ routeId, stale }),
      });
      const first = load("a", STAY);
      await load("b", STAY);
      slow.resolve(A);
      await first;

      expect(reports).toEqual([{ routeId: "item", stale: false }]);
    });

    test("an older reload that fails late answers with the value but does not report stale", async () => {
      const slow = deferred<Row | null>();
      const reports: Report[] = [];
      let turn = 0;
      const load = createReloadSafeLoader({
        read: (_key: string): Promise<Row | null> => {
          turn += 1;
          if (turn === 2) return slow.promise;
          return Promise.resolve(turn === 1 ? A : B);
        },
        keyOf: (key) => key,
        report: (routeId, stale) => reports.push({ routeId, stale }),
      });
      await load("a", STAY);
      const older = load("a", STAY);
      await load("a", STAY);
      slow.reject(new RequestFailure("Failed to load: 500"));
      await older;

      expect(reports.some((report) => report.stale)).toBe(false);
    });

    test("a late failure of an older reload does not report stale over the newer one", async () => {
      const slow = deferred<Row | null>();
      const reports: Report[] = [];
      let turn = 0;
      const load = createReloadSafeLoader({
        read: (_key: string): Promise<Row | null> => {
          turn += 1;
          return turn === 1 ? slow.promise : Promise.resolve(B);
        },
        keyOf: (key) => key,
        report: (routeId, stale) => reports.push({ routeId, stale }),
      });
      const first = load("a", STAY).catch(() => undefined);
      await load("b", STAY);
      slow.reject(new RequestFailure("Failed to load: 500"));
      await first;

      expect(reports).toEqual([{ routeId: "item", stale: false }]);
    });
  });
});

// 外から解決できる Promise。重なった読み込みの順を、テストが決めるために使う。
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}
