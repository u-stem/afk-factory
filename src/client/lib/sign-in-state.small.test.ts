import { describe, expect, test } from "bun:test";

import { signInState } from "@/client/lib/sign-in-state";

describe("signInState", () => {
  test("is checking before anything decided", () => {
    expect(signInState.get()).toBe("checking");
  });

  test("tells a subscriber the new state", () => {
    const seen: string[] = [];
    const unsubscribe = signInState.subscribe(() => {
      seen.push(signInState.get());
    });

    signInState.set("signed-in");
    unsubscribe();

    expect(seen).toEqual(["signed-in"]);
  });
});
