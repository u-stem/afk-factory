import { describe, expect, test } from "bun:test";

import { signInScreenUrl, takeSignInCode } from "@/shared/sign-in-url";

describe("signInScreenUrl", () => {
  test("puts the code in the hash", () => {
    expect(signInScreenUrl("http://127.0.0.1:23500", "abc_-1")).toBe(
      "http://127.0.0.1:23500/#sign-in=abc_-1",
    );
  });

  test("keeps the path of the screen", () => {
    expect(signInScreenUrl("http://127.0.0.1:23500/items/a", "once")).toBe(
      "http://127.0.0.1:23500/items/a#sign-in=once",
    );
  });
});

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
