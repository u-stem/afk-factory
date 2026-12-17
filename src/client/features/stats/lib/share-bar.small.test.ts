import { describe, expect, test } from "bun:test";

import { shareBar } from "@/client/features/stats/lib/share-bar";

describe("shareBar", () => {
  test("is the share of the part in the total as a percent", () => {
    expect(shareBar(1, 4).percent).toBe(25);
  });

  test("keeps a tiny share without rounding it", () => {
    expect(shareBar(1, 200).percent).toBe(0.5);
  });

  test("fills the whole track when the part is the total", () => {
    expect(shareBar(7, 7).percent).toBe(100);
  });

  test("draws no fill for a part of 0", () => {
    expect(shareBar(0, 7).percent).toBe(0);
  });

  test("clamps a part larger than the total to the whole track", () => {
    expect(shareBar(9, 7).percent).toBe(100);
  });

  test("clamps a negative part to no fill", () => {
    expect(shareBar(-1, 7).percent).toBe(0);
  });

  test("has a total when the total is positive", () => {
    expect(shareBar(1, 4).hasTotal).toBe(true);
  });

  test("has no total when the total is 0", () => {
    expect(shareBar(0, 0).hasTotal).toBe(false);
  });

  test("has no fill when the total is 0, even for a part above it", () => {
    expect(shareBar(3, 0).percent).toBe(0);
  });

  test("has no total when the total is negative", () => {
    expect(shareBar(1, -1).hasTotal).toBe(false);
  });
});
