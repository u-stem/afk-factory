import { describe, expect, test } from "bun:test";

import {
  createMemoryHistory,
  createRootRoute,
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

  test("待っている間に始めた読み直しの後も、次の頼みで読み直す", async () => {
    const world = await startRouter();
    world.hold();
    const running = world.router.invalidate();
    const reloaded = world.router.invalidate();
    world.release();
    await Promise.all([running, reloaded]);
    world.save("later");

    await world.router.invalidate();

    expect(world.shown()).toBe("later");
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
