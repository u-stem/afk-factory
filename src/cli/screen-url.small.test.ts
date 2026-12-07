import { describe, expect, test } from "bun:test";

import { screenUrl } from "@/cli/screen-url";

const BASE = "http://127.0.0.1:23500";

describe("screenUrl", () => {
  test("points at the screen of the item", () => {
    expect(screenUrl(BASE, "0192ce07-0000-7000-8000-000000000016")).toBe(
      "http://127.0.0.1:23500/items/0192ce07-0000-7000-8000-000000000016",
    );
  });

  test("points at the entrance of the screen without an item", () => {
    expect(screenUrl(BASE)).toBe("http://127.0.0.1:23500");
  });

  test("keeps an id from changing the destination or the path", () => {
    const url = new URL(screenUrl(BASE, "//evil.example/../x?y#z"));

    expect([url.origin, url.pathname]).toEqual([
      BASE,
      "/items/%2F%2Fevil.example%2F..%2Fx%3Fy%23z",
    ]);
  });
});
