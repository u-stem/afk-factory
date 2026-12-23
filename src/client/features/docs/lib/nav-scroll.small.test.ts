import { describe, expect, test } from "bun:test";

import { scrollTopToShow } from "@/client/features/docs/lib/nav-scroll";

const VIEW = { scrollTop: 100, height: 200 };

describe("scrollTopToShow", () => {
  test("stays when the block is in view", () => {
    expect(scrollTopToShow(VIEW, { top: 150, height: 40 }, 10)).toBe(100);
  });

  test("moves down just enough for a block below", () => {
    expect(scrollTopToShow(VIEW, { top: 290, height: 40 }, 10)).toBe(140);
  });

  test("moves up just enough for a block above", () => {
    expect(scrollTopToShow(VIEW, { top: 60, height: 40 }, 10)).toBe(50);
  });

  test("shows the top of a block taller than the view", () => {
    expect(scrollTopToShow(VIEW, { top: 290, height: 400 }, 10)).toBe(280);
  });

  test("does not go above the start", () => {
    expect(scrollTopToShow(VIEW, { top: 5, height: 40 }, 10)).toBe(0);
  });
});
