import { describe, expect, test } from "bun:test";

import type { BackTarget } from "@/client/lib/back-target";
import { returnToList } from "@/client/lib/return-to-list";

const DETAIL = "/scheduled-checks/7";
const LIST = "/scheduled-checks";

// したことを順に残すルーター。履歴を戻ると、着いた画面の読み込みが終わったことを知らせる。
function fakeRouter(pathname: string, fails = false) {
  const calls: string[] = [];
  const listeners = new Set<() => void>();
  const done = (call: string) => {
    calls.push(call);
    return fails ? Promise.reject(new Error("offline")) : Promise.resolve();
  };
  return {
    calls,
    listeners,
    state: { location: { pathname } },
    history: {
      go: (steps: number) => {
        calls.push(`go ${steps}`);
        for (const listener of listeners) listener();
      },
    },
    subscribe: (_event: "onResolved", listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    navigate: ({ to, replace }: { to: string; replace: true }) =>
      done(`navigate ${to} ${replace}`),
    invalidate: () => done("invalidate"),
  };
}

const FROM_LIST: BackTarget = {
  title: "点検",
  href: LIST,
  historySteps: 2,
};

describe("returnToList", () => {
  test.each<[string, string, BackTarget, readonly string[]]>([
    ["the list came before", DETAIL, FROM_LIST, ["go -2"]],
    [
      "the detail was opened directly",
      DETAIL,
      { title: "点検", href: LIST, historySteps: undefined },
      ["navigate /scheduled-checks true"],
    ],
    [
      "another screen came before",
      DETAIL,
      { title: "統計", href: "/stats", historySteps: 1 },
      ["navigate /scheduled-checks true"],
    ],
    ["the user has left the detail", "/items/a", FROM_LIST, ["invalidate"]],
  ])("does what fits when %s", async (_case, pathname, back, calls) => {
    const router = fakeRouter(pathname);

    await returnToList(router, { detail: DETAIL, list: LIST }, back);

    expect(router.calls).toEqual([...calls]);
  });

  test("stops waiting for the list once it is there", async () => {
    const router = fakeRouter(DETAIL);

    await returnToList(router, { detail: DETAIL, list: LIST }, FROM_LIST);

    expect(router.listeners.size).toBe(0);
  });

  test.each([DETAIL, "/items/a"])(
    "does not fail at %s when nothing can be read",
    async (pathname) => {
      const back = { title: "点検", href: LIST, historySteps: undefined };

      expect(
        await returnToList(
          fakeRouter(pathname, true),
          { detail: DETAIL, list: LIST },
          back,
        ),
      ).toBeUndefined();
    },
  );
});
