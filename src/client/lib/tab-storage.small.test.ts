import { afterEach, describe, expect, test } from "bun:test";

import { tabStorage } from "@/client/lib/tab-storage";

afterEach(() => {
  Reflect.deleteProperty(globalThis, "sessionStorage");
});

describe("tabStorage", () => {
  test("returns the session storage of the tab", () => {
    const storage = {};
    Object.defineProperty(globalThis, "sessionStorage", {
      value: storage,
      configurable: true,
    });

    expect(tabStorage() === storage).toBe(true);
  });

  test("returns null when merely touching the session storage throws", () => {
    Object.defineProperty(globalThis, "sessionStorage", {
      get: () => {
        throw new Error("denied");
      },
      configurable: true,
    });

    expect(tabStorage()).toBeNull();
  });

  test("returns null in an environment without a session storage", () => {
    expect(tabStorage()).toBeNull();
  });
});
