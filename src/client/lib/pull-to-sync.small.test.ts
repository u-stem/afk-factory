import { describe, expect, test } from "bun:test";

import { reachesSync, syncPullHeight } from "@/client/lib/pull-to-sync";

describe("syncPullHeight", () => {
  test("opens nothing where the finger was first known to pull", () => {
    expect(syncPullHeight(6)).toBe(0);
  });

  test("opens nothing for a finger that went back above its start", () => {
    expect(syncPullHeight(-40)).toBe(0);
  });

  test("gives way less and less", () => {
    const first = syncPullHeight(106) - syncPullHeight(6);
    const second = syncPullHeight(206) - syncPullHeight(106);

    expect(second).toBeLessThan(first);
  });

  test("never pushes the list off the screen", () => {
    expect(syncPullHeight(5000)).toBeLessThanOrEqual(150);
  });
});

describe("reachesSync", () => {
  test.each([
    ["a small pull that only shows the time", 60, false],
    ["a pull that a thumb makes on purpose", 160, true],
  ])("%s", (_name, dy, expected) => {
    expect(reachesSync(syncPullHeight(dy))).toBe(expected);
  });
});
