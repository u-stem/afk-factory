import { describe, expect, test } from "bun:test";

import { waveAt } from "@/client/lib/skeleton-wave";

const delayOf = (x: number) => Number.parseInt(waveAt(x).animationDelay, 10);

describe("waveAt", () => {
  test("reaches the right later than the left", () => {
    expect(delayOf(1)).toBeGreaterThan(delayOf(0));
  });

  test("is already moving everywhere when the skeleton appears", () => {
    expect(delayOf(1)).toBeLessThan(0);
  });
});
