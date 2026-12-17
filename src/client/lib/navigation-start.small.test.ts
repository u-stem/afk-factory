import { describe, expect, test } from "bun:test";

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
} from "@tanstack/react-router";

import { subscribeNavigationStart } from "@/client/lib/navigation-start";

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

// 置き換えの移動は、最初の読み込みが終わった後に始まるので、収まるまで待つ。
async function settle(router: ReturnType<typeof createTestRouter>) {
  for (let round = 0; round < 3; round++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await router.latestLoadPromise;
  }
}

// 移り始めの知らせで受け取った、移る先のパスを集める。
function collectStartedPaths(router: ReturnType<typeof createTestRouter>) {
  const paths: string[] = [];
  subscribeNavigationStart(router, (event) => {
    paths.push(event.toLocation.pathname);
  });
  return paths;
}

describe("subscribeNavigationStart", () => {
  test("知らせる: 普通の移動の移る先", async () => {
    const router = createTestRouter();
    await router.load();
    const paths = collectStartedPaths(router);

    await router.navigate({ href: "/plain" });

    expect(paths).toEqual(["/plain"]);
  });

  test("知らせる: 置き換えで移る前の先と、置き換えた後の先", async () => {
    const router = createTestRouter();
    await router.load();
    const paths = collectStartedPaths(router);

    await router.navigate({ href: "/redirecting" });
    await settle(router);

    expect(paths).toEqual(["/redirecting", "/target"]);
  });

  test("知らせる: 置き換えが起きた後の、普通の移動も", async () => {
    const router = createTestRouter();
    await router.load();
    await router.navigate({ href: "/redirecting" });
    await settle(router);
    const paths = collectStartedPaths(router);

    await router.navigate({ href: "/plain" });

    expect(paths).toEqual(["/plain"]);
  });

  test("知らせる: 置き換えが起きた後の、履歴を戻る移動も", async () => {
    const router = createTestRouter();
    await router.load();
    await router.navigate({ href: "/redirecting" });
    await settle(router);
    await router.navigate({ href: "/plain" });
    await settle(router);
    const paths = collectStartedPaths(router);
    // 履歴をたどったときの読み込みは、アプリでは `Transitioner` が履歴を見て始める。
    router.history.subscribe(() => void router.load());

    router.history.back();
    await settle(router);

    expect(paths).toEqual(["/target"]);
  });

  test("知らせる: 置き換えが起きた後の、読み直しも、今のパスで", async () => {
    const router = createTestRouter();
    await router.load();
    await router.navigate({ href: "/redirecting" });
    await settle(router);
    const paths = collectStartedPaths(router);

    await router.invalidate();

    expect(paths).toEqual(["/target"]);
  });

  test("知らせない: 外した後", async () => {
    const router = createTestRouter();
    await router.load();
    const paths: string[] = [];
    const unsubscribe = subscribeNavigationStart(router, (event) => {
      paths.push(event.toLocation.pathname);
    });
    unsubscribe();

    await router.navigate({ href: "/plain" });

    expect(paths).toEqual([]);
  });
});
