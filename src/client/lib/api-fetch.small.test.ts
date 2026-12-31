import { afterEach, describe, expect, test } from "bun:test";

import { ACCESS_KEY_STORAGE_KEY } from "@/client/lib/access-key";
import { apiChanges, apiFetch, createApiFetch } from "@/client/lib/api-fetch";
import { signInState } from "@/client/lib/sign-in-state";

// 鍵の置き場と、送った要求の記録と、サインインしていないと知らせた回数を持つ、`apiFetch`。
function setup(
  initialKey: string | null,
  answer: (authorization: string | null, attempt: number) => number,
  onSend: (keys: { key: string | null }) => void = () => {},
) {
  const keys = { key: initialKey };
  const sent: (string | null)[] = [];
  let signedOut = 0;
  const fetchWithKey = createApiFetch({
    send: async (_input, init) => {
      const authorization = new Headers(init?.headers).get("Authorization");
      sent.push(authorization);
      onSend(keys);
      return new Response(null, {
        status: answer(authorization, sent.length),
      });
    },
    keys: {
      read: () => keys.key,
      forget: (key) => {
        if (keys.key === key) keys.key = null;
      },
    },
    signedOut: () => {
      signedOut += 1;
    },
  });
  return { fetchWithKey, keys, sent, signedOut: () => signedOut };
}

// 約束が、少し待っても解決しないか。
async function neverSettles(promise: Promise<unknown>): Promise<boolean> {
  const waiting = Symbol("waiting");
  const first = await Promise.race([
    promise,
    new Promise((resolve) => setImmediate(() => resolve(waiting))),
  ]);
  return first === waiting;
}

describe("createApiFetch", () => {
  test("adds the key to the request", async () => {
    const { fetchWithKey, sent } = setup("abc", () => 200);

    await fetchWithKey("/api/factory");

    expect(sent).toEqual(["Bearer abc"]);
  });

  test("keeps the headers that the caller wrote", async () => {
    const types: (string | null)[] = [];
    const fetchWithKey = createApiFetch({
      send: async (_input, init) => {
        types.push(new Headers(init?.headers).get("Content-Type"));
        return new Response(null);
      },
      keys: { read: () => "abc", forget: () => {} },
      signedOut: () => {},
    });

    await fetchWithKey("/api/factory", {
      headers: { "Content-Type": "application/json" },
    });

    expect(types).toEqual(["application/json"]);
  });

  test("sends no header without a key", async () => {
    const { fetchWithKey, sent } = setup(null, () => 200);

    await fetchWithKey("/api/factory");

    expect(sent).toEqual([null]);
  });

  test("returns an answer other than 401", async () => {
    const { fetchWithKey } = setup("abc", () => 500);

    expect((await fetchWithKey("/api/factory")).status).toBe(500);
  });

  test("never settles when the server refuses the key", async () => {
    const { fetchWithKey } = setup("abc", () => 401);

    expect(await neverSettles(fetchWithKey("/api/factory"))).toBe(true);
  });

  test("forgets the refused key and says that the screen is signed out", async () => {
    const { fetchWithKey, keys, signedOut } = setup("abc", () => 401);

    await neverSettles(fetchWithKey("/api/factory"));

    expect([keys.key, signedOut()]).toEqual([null, 1]);
  });

  test("says that the screen is signed out when it had no key", async () => {
    const { fetchWithKey, signedOut } = setup(null, () => 401);

    await neverSettles(fetchWithKey("/api/factory"));

    expect(signedOut()).toBe(1);
  });

  test("sends again with a key that another tab saved meanwhile", async () => {
    const { fetchWithKey, sent } = setup(
      "old",
      (_authorization, attempt) => (attempt === 1 ? 401 : 200),
      (keys) => {
        keys.key = "new";
      },
    );

    const response = await fetchWithKey("/api/factory");

    expect([response.status, sent]).toEqual([
      200,
      ["Bearer old", "Bearer new"],
    ]);
  });
});

describe("apiFetch", () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = realFetch;
    Reflect.deleteProperty(globalThis, "localStorage");
    signInState.set("checking");
  });

  test("signs the screen out when the server refuses the key of this browser", async () => {
    const values = new Map([[ACCESS_KEY_STORAGE_KEY, "abc"]]);
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        removeItem: (key: string) => void values.delete(key),
      },
      configurable: true,
    });
    globalThis.fetch = Object.assign(
      async () => new Response(null, { status: 401 }),
      { preconnect: realFetch.preconnect },
    );

    await neverSettles(apiFetch("/api/factory"));

    expect(signInState.get()).toBe("signed-out");
  });
});

describe("apiChanges", () => {
  // `send` の間と、答えの後に、数がいくつ進んだかを返す。
  async function changesOf(method: string | undefined, status = 200) {
    let before = apiChanges();
    const steps: number[] = [];
    const step = () => {
      steps.push(apiChanges() - before);
      before = apiChanges();
    };
    const send = createApiFetch({
      send: async () => {
        step();
        return new Response(null, { status });
      },
      keys: { read: () => "abc", forget: () => undefined },
      signedOut: () => undefined,
    });
    await send("/api/items", method === undefined ? {} : { method });
    step();
    return steps;
  }

  test.each(["POST", "PUT", "PATCH", "DELETE"])(
    "moves on before and after %s, so that no read across it is kept",
    async (method) => {
      expect(await changesOf(method)).toEqual([1, 1]);
    },
  );

  test.each(["GET", undefined])("stays for %s", async (method) => {
    expect(await changesOf(method)).toEqual([0, 0]);
  });

  test("moves on after a request that did not arrive", async () => {
    const send = createApiFetch({
      send: () => Promise.reject(new TypeError("Failed to fetch")),
      keys: { read: () => "abc", forget: () => undefined },
      signedOut: () => undefined,
    });
    const before = apiChanges();
    await send("/api/items", { method: "POST" }).catch(() => undefined);

    expect(apiChanges() - before).toBe(2);
  });
});
