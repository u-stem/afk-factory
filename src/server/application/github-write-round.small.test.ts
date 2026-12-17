import { describe, expect, test } from "bun:test";

import {
  awaitWriteSlot,
  createBackoff,
  createRetryLater,
  MAX_WRITES_PER_ROUND,
  READ_RETRY_BASE_MS,
  READ_RETRY_MAX_MS,
  WRITE_PAUSE_MS,
} from "@/server/application/github-write-round";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/rate-limit-backoff";

const START = new Date("2026-12-17T00:00:00.000Z");

// 進められる時計。`set` に時刻(ミリ秒)を渡して、今を動かす。
function clockAt(startMs: number = START.getTime()) {
  let nowMs = startMs;
  return {
    now: () => new Date(nowMs),
    set: (ms: number) => {
      nowMs = ms;
    },
  };
}

describe("createBackoff", () => {
  test("is not active before it starts", () => {
    const backoff = createBackoff(clockAt());

    expect(backoff.isActive(START.getTime())).toBe(false);
  });

  test("is active just before the backoff ends", () => {
    const backoff = createBackoff(clockAt());
    backoff.start();

    expect(backoff.isActive(START.getTime() + RATE_LIMIT_BACKOFF_MS - 1)).toBe(
      true,
    );
  });

  test("counts the backoff from the time of the start call", () => {
    const clock = clockAt();
    const backoff = createBackoff(clock);
    clock.set(START.getTime() + 5_000);
    backoff.start();

    expect(
      backoff.isActive(START.getTime() + 5_000 + RATE_LIMIT_BACKOFF_MS - 1),
    ).toBe(true);
  });

  test("ends the backoff at the end of the length counted from the start call", () => {
    const clock = clockAt();
    const backoff = createBackoff(clock);
    clock.set(START.getTime() + 5_000);
    backoff.start();

    expect(
      backoff.isActive(START.getTime() + 5_000 + RATE_LIMIT_BACKOFF_MS),
    ).toBe(false);
  });

  test("is not active when the backoff ends", () => {
    const backoff = createBackoff(clockAt());
    backoff.start();

    expect(backoff.isActive(START.getTime() + RATE_LIMIT_BACKOFF_MS)).toBe(
      false,
    );
  });
});

describe("createRetryLater", () => {
  test("does not hold a key that never failed", () => {
    const retry = createRetryLater<string>(clockAt());

    expect(retry.isHeld("a", START.getTime())).toBe(false);
  });

  test("holds a key for the base length after the first failure", () => {
    const retry = createRetryLater<string>(clockAt());
    retry.holdOff("a");

    expect(retry.isHeld("a", START.getTime() + READ_RETRY_BASE_MS - 1)).toBe(
      true,
    );
  });

  test("lets a key go when the base length has passed", () => {
    const retry = createRetryLater<string>(clockAt());
    retry.holdOff("a");

    expect(retry.isHeld("a", START.getTime() + READ_RETRY_BASE_MS)).toBe(false);
  });

  test("doubles the length after the second failure in a row", () => {
    const retry = createRetryLater<string>(clockAt());
    retry.holdOff("a");
    retry.holdOff("a");

    expect(
      retry.isHeld("a", START.getTime() + 2 * READ_RETRY_BASE_MS - 1),
    ).toBe(true);
  });

  test("stops doubling at the upper bound", () => {
    const retry = createRetryLater<string>(clockAt());
    for (let i = 0; i < 20; i += 1) retry.holdOff("a");

    expect(retry.isHeld("a", START.getTime() + READ_RETRY_MAX_MS)).toBe(false);
  });

  test("keeps holding up to the upper bound", () => {
    const retry = createRetryLater<string>(clockAt());
    for (let i = 0; i < 20; i += 1) retry.holdOff("a");

    expect(retry.isHeld("a", START.getTime() + READ_RETRY_MAX_MS - 1)).toBe(
      true,
    );
  });

  test("counts the length from the time of the failure", () => {
    const clock = clockAt();
    const retry = createRetryLater<string>(clock);
    clock.set(START.getTime() + 5_000);
    retry.holdOff("a");

    expect(
      retry.isHeld("a", START.getTime() + 5_000 + READ_RETRY_BASE_MS - 1),
    ).toBe(true);
  });

  test("forgets a key on release", () => {
    const retry = createRetryLater<string>(clockAt());
    retry.holdOff("a");
    retry.release("a");

    expect(retry.isHeld("a", START.getTime())).toBe(false);
  });

  test("starts over from the base length after a release", () => {
    const retry = createRetryLater<string>(clockAt());
    retry.holdOff("a");
    retry.holdOff("a");
    retry.release("a");
    retry.holdOff("a");

    expect(retry.isHeld("a", START.getTime() + READ_RETRY_BASE_MS)).toBe(false);
  });

  test("keeps keys apart", () => {
    const retry = createRetryLater<string>(clockAt());
    retry.holdOff("a");

    expect(retry.isHeld("b", START.getTime())).toBe(false);
  });
});

describe("awaitWriteSlot", () => {
  test("lets the first write go without a pause", async () => {
    const pauses: number[] = [];

    await awaitWriteSlot({ writes: 0 }, async (ms) => {
      pauses.push(ms);
    });

    expect(pauses).toEqual([]);
  });

  test("answers undefined when there is room", async () => {
    const next = await awaitWriteSlot({ writes: 0 }, async () => {});

    expect(next).toBeUndefined();
  });

  test("pauses before every write after the first", async () => {
    const pauses: number[] = [];

    await awaitWriteSlot({ writes: 1 }, async (ms) => {
      pauses.push(ms);
    });

    expect(pauses).toEqual([WRITE_PAUSE_MS]);
  });

  test("lets the last write of the round go", async () => {
    const next = await awaitWriteSlot(
      { writes: MAX_WRITES_PER_ROUND - 1 },
      async () => {},
    );

    expect(next).toBeUndefined();
  });

  test("answers full when the cap is reached", async () => {
    const next = await awaitWriteSlot(
      { writes: MAX_WRITES_PER_ROUND },
      async () => {},
    );

    expect(next).toBe("full");
  });

  test("does not pause when the cap is reached", async () => {
    const pauses: number[] = [];

    await awaitWriteSlot({ writes: MAX_WRITES_PER_ROUND }, async (ms) => {
      pauses.push(ms);
    });

    expect(pauses).toEqual([]);
  });
});
