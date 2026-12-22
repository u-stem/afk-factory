import { describe, expect, test } from "bun:test";

import { loopbackLocation, takeSignInCode } from "@/client/lib/sign-in-hash";

describe("takeSignInCode", () => {
  test("reads the code", () => {
    expect(takeSignInCode("#sign-in=abc_-1")).toBe("abc_-1");
  });

  test.each([
    ["no hash", ""],
    ["another hash", "#section"],
    ["an empty code", "#sign-in="],
  ])("finds no code in %s", (_case, hash) => {
    expect(takeSignInCode(hash)).toBeUndefined();
  });
});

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
