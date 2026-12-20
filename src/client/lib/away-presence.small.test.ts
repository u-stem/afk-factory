import { describe, expect, test } from "bun:test";

import { awayPresence } from "@/client/lib/away-presence";

describe("awayPresence", () => {
  test("starts as not away", () => {
    expect(awayPresence.get()).toBe(false);
  });

  test("keeps what was set", () => {
    awayPresence.set(true);
    expect(awayPresence.get()).toBe(true);
    awayPresence.set(false);
  });

  test("tells the listener when it changes", () => {
    let told = 0;
    const stop = awayPresence.subscribe(() => {
      told += 1;
    });
    awayPresence.set(true);
    stop();
    awayPresence.set(false);
    expect(told).toBe(1);
  });
});
