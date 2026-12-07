import { describe, expect, test } from "bun:test";

import { isNavigating } from "@/client/lib/navigation-state";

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
