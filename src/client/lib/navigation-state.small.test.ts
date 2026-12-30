import { describe, expect, test } from "bun:test";

import {
  drawnLocation,
  isNavigating,
  waitsInSkeleton,
} from "@/client/lib/navigation-state";

describe("isNavigating", () => {
  test("is true while the first location is not resolved yet", () => {
    expect(isNavigating("/items/a", undefined)).toBe(true);
  });

  test("is true while another location is being loaded", () => {
    expect(isNavigating("/items/b", "/items/a")).toBe(true);
  });

  test("is false once the location is resolved", () => {
    expect(isNavigating("/items/a", "/items/a")).toBe(false);
  });

  test("is false while the same location is reloaded", () => {
    // `router.invalidate()` は、位置を変えずに loader を読み直す。
    expect(isNavigating("/done?limit=50", "/done?limit=50")).toBe(false);
  });
});

describe("drawnLocation", () => {
  test("is the one before while the next one is read", () => {
    expect(
      drawnLocation({ isLoading: true, location: "b", resolvedLocation: "a" }),
    ).toBe("a");
  });

  test("is the next one once its skeleton is drawn", () => {
    expect(
      drawnLocation({ isLoading: false, location: "b", resolvedLocation: "a" }),
    ).toBe("b");
  });

  test("is the first one while nothing was drawn before", () => {
    expect(drawnLocation({ isLoading: true, location: "a" })).toBe("a");
  });
});

describe("waitsInSkeleton", () => {
  const PLAIN = { options: {} };
  const WITH_SKELETON = { options: { pendingComponent: () => null } };

  test("is true when a route of the target has a skeleton", () => {
    expect(
      waitsInSkeleton({ shellReady: true, targets: [PLAIN, WITH_SKELETON] }),
    ).toBe(true);
  });

  test("is false when no route of the target has one", () => {
    expect(waitsInSkeleton({ shellReady: true, targets: [PLAIN] })).toBe(false);
  });

  test("is false while the shell that would hold the skeleton is not drawn", () => {
    expect(
      waitsInSkeleton({ shellReady: false, targets: [PLAIN, WITH_SKELETON] }),
    ).toBe(false);
  });
});
