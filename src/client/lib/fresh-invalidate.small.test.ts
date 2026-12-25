import { describe, expect, test } from "bun:test";

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";

import { createFreshInvalidate } from "@/client/lib/fresh-invalidate";

// 実物のルーターを、メモリ上の履歴で動かす。loader は、呼ばれた時点のデータを読み、`release` を呼ぶまで返さない。
async function startRouter() {
  let saved = "before";
  let reads = 0;
  let gate = Promise.withResolvers<void>();
  gate.resolve();
  const rootRoute = createRootRoute({
    loader: async () => {
      reads += 1;
      const value = saved;
      await gate.promise;
      return value;
    },
  });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/"] }),
    defaultStaleReloadMode: "blocking",
    isServer: false,
    origin: "http://localhost",
  });
  router.invalidate = createFreshInvalidate(router);
  await router.load();
  reads = 0;
  return {
    router,
    save: (value: string) => {
      saved = value;
    },
    hold: () => {
      gate = Promise.withResolvers<void>();
    },
    release: () => gate.resolve(),
    reads: () => reads,
    shown: () => router.stores.matches.get()[0]?.loaderData,
  };
}

describe("createFreshInvalidate", () => {
  test("読み込みの途中で頼まれたら、終わってから読み直し、変えた後のデータを出す", async () => {
    const world = await startRouter();
    world.hold();
    const running = world.router.invalidate();
    world.save("after");

    const reloaded = world.router.invalidate();
    world.release();
    await Promise.all([running, reloaded]);

    expect(world.shown()).toBe("after");
  });

  test("読み込みの途中でいくつ頼まれても、読み直すのは1回である", async () => {
    const world = await startRouter();
    world.hold();
    const running = world.router.invalidate();

    const reloads = [world.router.invalidate(), world.router.invalidate()];
    world.release();
    await Promise.all([running, ...reloads]);

    expect(world.reads()).toBe(2);
  });

  test("待った読み直しの後も、読み込みの途中の頼みで、もう一度読み直す", async () => {
    const world = await startRouter();
    world.hold();
    const first = [world.router.invalidate(), world.router.invalidate()];
    world.release();
    await Promise.all(first);

    world.hold();
    const running = world.router.invalidate();
    world.save("later");
    const reloaded = world.router.invalidate();
    world.release();
    await Promise.all([running, reloaded]);

    expect(world.shown()).toBe("later");
  });

  // 待つ間に移った画面の loader が、変える前のデータを読み始めている場合である。
  test("待つ間に別の画面の読み込みが始まれば、それも待ってから読み直す", async () => {
    let saved = "before";
    const gates = {
      a: Promise.withResolvers<void>(),
      b: Promise.withResolvers<void>(),
    };
    let held = false;
    const rootRoute = createRootRoute();
    const screen = (name: "a" | "b") =>
      createRoute({
        getParentRoute: () => rootRoute,
        path: `/${name}`,
        loader: async () => {
          const value = saved;
          if (held) await gates[name].promise;
          return value;
        },
      });
    const router = createRouter({
      routeTree: rootRoute.addChildren([screen("a"), screen("b")]),
      history: createMemoryHistory({ initialEntries: ["/a"] }),
      defaultStaleReloadMode: "blocking",
      isServer: false,
      origin: "http://localhost",
    });
    router.invalidate = createFreshInvalidate(router);
    await router.load();

    held = true;
    const running = router.invalidate();
    const waiting = router.invalidate();
    const moved = router.navigate({ href: "/b" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    saved = "after";
    const joined = router.invalidate();
    gates.a.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    gates.b.resolve();
    await Promise.all([running, waiting, moved, joined]);

    expect(router.stores.matches.get().at(-1)?.loaderData).toBe("after");
  });

  test("読み込みの途中でなければ、すぐ1回だけ読み直す", async () => {
    const world = await startRouter();

    await world.router.invalidate();

    expect(world.reads()).toBe(1);
  });

  test("条件を付けた頼みは、条件をそのまま渡す", async () => {
    const world = await startRouter();
    const asked: string[] = [];

    await world.router.invalidate({
      filter: ({ routeId }) => {
        asked.push(routeId);
        return true;
      },
    });

    expect(asked).toContain("__root__");
  });
});
