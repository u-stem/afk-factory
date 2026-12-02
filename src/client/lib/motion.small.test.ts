import { describe, expect, test } from "bun:test";

import { tapMotion } from "@/client/lib/motion";

describe("tapMotion", () => {
  test("shrinks while pressed", () => {
    expect(tapMotion(false)).toEqual({ whileTap: { scale: 0.96 } });
  });

  test("adds no press reaction with reduced motion", () => {
    expect(tapMotion(true)).toEqual({});
  });
});
