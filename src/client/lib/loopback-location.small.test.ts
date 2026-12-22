import { describe, expect, test } from "bun:test";

import { loopbackLocation } from "@/client/lib/loopback-location";

describe("loopbackLocation", () => {
  test("moves a localhost screen to the loopback address, keeping the rest", () => {
    expect(loopbackLocation("http://localhost:23500/auto?a=1#sign-in=x")).toBe(
      "http://127.0.0.1:23500/auto?a=1#sign-in=x",
    );
  });

  test("leaves the loopback address alone", () => {
    expect(loopbackLocation("http://127.0.0.1:23500/")).toBeUndefined();
  });
});
