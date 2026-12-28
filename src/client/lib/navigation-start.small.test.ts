import { describe, expect, test } from "bun:test";

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
} from "@tanstack/react-router";

import {
  type NavigationStart,
  subscribeNavigationStart,
} from "@/client/lib/navigation-start";

// 実物のルーターを、メモリ上の履歴で動かす。`/redirecting` は `/target` へ置き換えて移る。
function createTestRouter() {
  const rootRoute = createRootRoute();
  const routes = [
    createRoute({ getParentRoute: () => rootRoute, path: "/" }),
    createRoute({ getParentRoute: () => rootRoute, path: "/plain" }),
    createRoute({ getParentRoute: () => rootRoute, path: "/target" }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/redirecting",
      beforeLoad: () => {
        throw redirect({ href: "/target", replace: true });
      },
    }),
  ];
  return createRouter({
    routeTree: rootRoute.addChildren(routes),
    history: createMemoryHistory({ initialEntries: ["/"] }),
    // ブラウザの外でも、置き換えの移動(クライアントでだけ起きる)を動かす。origin は、`window` を探させないために渡す。
    isServer: false,
    origin: "http://localhost",
  });
}

type TestRouter = ReturnType<typeof createTestRouter>;

// 読み込みが収まるまで待ち、`Transitioner`(react-router)が読み込みの後にすることを真似る。
// アプリでは、`Transitioner` が解決済みの位置(`resolvedLocation`)を、画面が出た後に今の位置へ進める。
// これを真似ないと、`fromLocation` が常に undefined になり、`pathChanged` が常に true になる。
// 置き換えの移動は、最初の読み込みが終わった後に始まるので、何度か待つ。
async function settle(router: TestRouter) {
  for (let round = 0; round < 3; round++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await router.latestLoadPromise;
  }
  router.stores.resolvedLocation.set(router.stores.location.get());
}

async function startRouter() {
  const router = createTestRouter();
  await router.load();
  await settle(router);
  return router;
}

async function go(router: TestRouter, href: string) {
  await router.navigate({ href });
  await settle(router);
}

// 移り始めの知らせを、受け取った順に集める。
function collectEvents(router: TestRouter) {
  const events: NavigationStart[] = [];
  subscribeNavigationStart(router, (event) => {
    events.push(event);
  });
  return events;
}

function toPaths(events: readonly NavigationStart[]) {
  return events.map((event) => event.toLocation.pathname);
}

describe("subscribeNavigationStart", () => {
  describe("普通の移動", () => {
    test("移る先のパスを知らせる", async () => {
      const router = await startRouter();
      const events = collectEvents(router);

      await go(router, "/plain");

      expect(toPaths(events)).toEqual(["/plain"]);
    });

    test("パスが変わることを知らせる", async () => {
      const router = await startRouter();
      const events = collectEvents(router);

      await go(router, "/plain");

      expect(events.map((event) => event.pathChanged)).toEqual([true]);
    });

    test("移る前の画面のパスを知らせる", async () => {
      const router = await startRouter();
      const events = collectEvents(router);

      await go(router, "/plain");

      expect(events.map((event) => event.fromLocation?.pathname)).toEqual([
        "/",
      ]);
    });
  });

  // 画面は出たが、着いた位置(`resolvedLocation`)が、まだ記録されていない間。
  describe("着いたと記録される前", () => {
    test("直接開いた画面を、移る前の画面として知らせる", async () => {
      const router = createTestRouter();
      await router.load();
      const events = collectEvents(router);

      await go(router, "/plain");

      expect(events.map((event) => event.fromLocation?.pathname)).toEqual([
        "/",
      ]);
    });

    test("移った先からすぐ戻るときは、移った先を、移る前の画面として知らせる", async () => {
      const router = await startRouter();
      const events = collectEvents(router);
      await router.navigate({ href: "/plain" });

      await router.navigate({ href: "/" });

      expect(events.map((event) => event.fromLocation?.pathname)).toEqual([
        "/",
        "/plain",
      ]);
    });

    test("移った先の読み直しは、パスが変わらないことを知らせる", async () => {
      const router = await startRouter();
      await router.navigate({ href: "/plain" });
      const events = collectEvents(router);

      await router.invalidate();

      expect(events.map((event) => event.pathChanged)).toEqual([false]);
    });

    test("最初の読み込みでは、移る前の画面がない", async () => {
      const router = createTestRouter();
      const events = collectEvents(router);

      await router.load();

      expect(events.map((event) => event.fromLocation)).toEqual([undefined]);
    });

    test("最初の読み込みは、パスが変わることを知らせる", async () => {
      const router = createTestRouter();
      const events = collectEvents(router);

      await router.load();

      expect(events.map((event) => event.pathChanged)).toEqual([true]);
    });
  });

  describe("置き換えが起きる移動", () => {
    test("置き換える前の先と、置き換えた後の先を、順に知らせる", async () => {
      const router = await startRouter();
      const events = collectEvents(router);

      await go(router, "/redirecting");

      expect(toPaths(events)).toEqual(["/redirecting", "/target"]);
    });

    test("どちらも、移る前の画面のパスを知らせる", async () => {
      const router = await startRouter();
      const events = collectEvents(router);

      await go(router, "/redirecting");

      expect(events.map((event) => event.fromLocation?.pathname)).toEqual([
        "/",
        "/",
      ]);
    });

    // 次の3つは、`back-target.small.test.ts` の、置き換えの移動の入力の形の根拠になる。
    test("どちらの履歴の項目も、移る前の項目の1つ先の位置にある", async () => {
      const router = await startRouter();
      const events = collectEvents(router);

      await go(router, "/redirecting");

      expect(events.map((event) => event.toLocation.state.__TSR_index)).toEqual(
        [1, 1],
      );
    });

    test("2つの履歴の項目の鍵は違う", async () => {
      const router = await startRouter();
      const events = collectEvents(router);

      await go(router, "/redirecting");

      expect(
        events[0]?.toLocation.state.__TSR_key ===
          events[1]?.toLocation.state.__TSR_key,
      ).toBe(false);
    });

    test("移る前の項目の鍵は、どちらでも同じである", async () => {
      const router = await startRouter();
      const events = collectEvents(router);
      const before = router.stores.location.get().state.__TSR_key;

      await go(router, "/redirecting");

      expect(
        events.map((event) => event.fromLocation?.state.__TSR_key),
      ).toEqual([before, before]);
    });
  });

  describe("置き換えが起きた後", () => {
    test("普通の移動も知らせる", async () => {
      const router = await startRouter();
      await go(router, "/redirecting");
      const events = collectEvents(router);

      await go(router, "/plain");

      expect(toPaths(events)).toEqual(["/plain"]);
    });

    test("履歴を戻る移動も知らせる", async () => {
      const router = await startRouter();
      await go(router, "/redirecting");
      await go(router, "/plain");
      const events = collectEvents(router);
      // 履歴をたどったときの読み込みは、アプリでは `Transitioner` が履歴を見て始める。
      router.history.subscribe(() => void router.load());

      router.history.back();
      await settle(router);

      expect(toPaths(events)).toEqual(["/target"]);
    });

    test("読み直しは、パスが変わらないことを知らせる", async () => {
      const router = await startRouter();
      await go(router, "/redirecting");
      const events = collectEvents(router);

      await router.invalidate();
      await settle(router);

      expect(events.map((event) => event.pathChanged)).toEqual([false]);
    });
  });

  test("受け取りをやめると、知らせない", async () => {
    const router = await startRouter();
    const paths: string[] = [];
    const unsubscribe = subscribeNavigationStart(router, (event) => {
      paths.push(event.toLocation.pathname);
    });
    unsubscribe();

    await go(router, "/plain");

    expect(paths).toEqual([]);
  });
});
