import { describe, expect, test } from "bun:test";

import { nextFollowing } from "@/client/features/assistant/lib/follow";

const at = (scrollTop: number) => ({
  scrollTop,
  clientHeight: 100,
  scrollHeight: 500,
});

describe("nextFollowing", () => {
  test("follows again at the end", () => {
    expect(nextFollowing(false, 0, at(400))).toBe(true);
  });

  test("stops when the person scrolls back", () => {
    expect(nextFollowing(true, 400, at(100))).toBe(false);
  });

  test("goes on when more text arrives before the news of a scroll", () => {
    expect(nextFollowing(true, 100, at(200))).toBe(true);
  });

  test("stays stopped while scrolling down towards the end", () => {
    expect(nextFollowing(false, 100, at(200))).toBe(false);
  });
});
