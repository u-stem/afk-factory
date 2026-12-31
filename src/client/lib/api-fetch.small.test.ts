import { afterEach, describe, expect, test } from "bun:test";

import { ACCESS_KEY_STORAGE_KEY } from "@/client/lib/access-key";
import {
  apiChanges,
  apiFetch,
  createApiFetch,
  uncountedApiFetch,
} from "@/client/lib/api-fetch";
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
    changing: () => undefined,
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
      changing: () => {},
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

  // 鍵を持つブラウザで、サーバーがいつも同じ答えを返す。
  function answerWith(status: number) {
    const values = new Map([[ACCESS_KEY_STORAGE_KEY, "abc"]]);
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        removeItem: (key: string) => void values.delete(key),
      },
      configurable: true,
    });
    globalThis.fetch = Object.assign(
      async () => new Response(null, { status }),
      { preconnect: realFetch.preconnect },
    );
  }

  test("signs the screen out when the server refuses the key of this browser", async () => {
    answerWith(401);

    await neverSettles(apiFetch("/api/factory"));

    expect(signInState.get()).toBe("signed-out");
  });

  test.each([
    ["counts a change", apiFetch, 2],
    ["leaves out what is sent uncounted", uncountedApiFetch, 0],
  ])("%s", async (_name, send, steps) => {
    answerWith(204);
    const before = apiChanges();
    await send("/api/items", { method: "PUT" });

    expect(apiChanges() - before).toBe(steps);
  });
});

describe("counting the changes", () => {
  // `send` の間と、答えの後に、知らせが何回来たかを返す。
  async function changesOf(
    method: string | undefined,
    answer: () => Response | Promise<Response> = () => new Response(null),
  ) {
    let count = 0;
    let during = 0;
    const send = createApiFetch({
      send: async () => {
        during = count;
        return answer();
      },
      keys: { read: () => "abc", forget: () => undefined },
      signedOut: () => undefined,
      changing: () => {
        count += 1;
      },
    });
    await send("/api/items", method === undefined ? {} : { method }).catch(
      () => undefined,
    );
    return [during, count - during];
  }

  test.each(["POST", "PUT", "PATCH", "DELETE"])(
    "tells before and after %s, so that no read across it is kept",
    async (method) => {
      expect(await changesOf(method)).toEqual([1, 1]);
    },
  );

  test.each(["GET", undefined])("tells nothing for %s", async (method) => {
    expect(await changesOf(method)).toEqual([0, 0]);
  });

  test("tells after a request that did not arrive", async () => {
    const failed = () => Promise.reject(new TypeError("Failed to fetch"));

    expect(await changesOf("POST", failed)).toEqual([1, 1]);
  });
});
