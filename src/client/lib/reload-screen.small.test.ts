import { afterEach, describe, expect, test } from "bun:test";

import { reloadScreen } from "@/client/lib/reload-screen";
import { markStale } from "@/client/lib/stale-data";

const routerShowing = (
  routeId: string,
  invalidate: () => Promise<void> = async () => {},
) => ({ invalidate, state: { matches: [{ routeId }] } });

afterEach(() => {
  markStale("/shown", false);
  markStale("/left", false);
});

describe("reloadScreen", () => {
  test("is true when the screen was read again", async () => {
    expect(await reloadScreen(routerShowing("/shown"))).toBe(true);
  });

  test("is false when the screen kept what it had read before", async () => {
    const router = routerShowing("/shown", async () => {
      markStale("/shown", true);
    });

    expect(await reloadScreen(router)).toBe(false);
  });

  test("ignores a screen that was left", async () => {
    markStale("/left", true);

    expect(await reloadScreen(routerShowing("/shown"))).toBe(true);
  });

  test("is false when the reload fails", async () => {
    const router = routerShowing("/shown", async () => {
      throw new Error("down");
    });

    expect(await reloadScreen(router)).toBe(false);
  });
});
