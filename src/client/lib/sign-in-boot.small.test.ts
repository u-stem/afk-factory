import { describe, expect, test } from "bun:test";

import { bootSignIn } from "@/client/lib/sign-in-boot";
import type { SignInState } from "@/client/lib/sign-in-state";

// 鍵の置き場と、サーバーの答えを決めて、決まった様子を集める。
async function boot(options: {
  readonly code?: string;
  readonly key?: string;
  readonly exchanged?: string;
  readonly open?: boolean;
}) {
  let key = options.key ?? null;
  const states: SignInState[] = [];
  const decided = Promise.withResolvers<SignInState>();
  bootSignIn(
    {
      code: options.code,
      keys: {
        read: () => key,
        save: (next) => {
          key = next;
        },
      },
      exchange: async () => options.exchanged,
      answersWithoutKey: async () => options.open ?? false,
    },
    (state) => {
      states.push(state);
      decided.resolve(state);
    },
  );
  const atOnce = [...states];
  await decided.promise;
  return { atOnce, states, key };
}

describe("bootSignIn", () => {
  test("shows the app at once when it has a key and no code", async () => {
    const { atOnce } = await boot({ key: "abc" });

    expect(atOnce).toEqual(["signed-in"]);
  });

  test("decides nothing before the code was exchanged", async () => {
    const { atOnce } = await boot({ code: "once", exchanged: "abc" });

    expect(atOnce).toEqual([]);
  });

  test("saves the key that the code gave", async () => {
    const { key, states } = await boot({ code: "once", exchanged: "abc" });

    expect([key, states]).toEqual(["abc", ["signed-in"]]);
  });

  test("keeps the key it has when the code is no longer good", async () => {
    const { key, states } = await boot({ code: "old", key: "abc" });

    expect([key, states]).toEqual(["abc", ["signed-in"]]);
  });

  test("is signed out with a bad code and no key", async () => {
    const { states } = await boot({ code: "old" });

    expect(states).toEqual(["signed-out"]);
  });

  test("is signed out without a key", async () => {
    const { states } = await boot({});

    expect(states).toEqual(["signed-out"]);
  });

  test("shows the app without a key when the server asks for none", async () => {
    const { states } = await boot({ open: true });

    expect(states).toEqual(["signed-in"]);
  });
});
