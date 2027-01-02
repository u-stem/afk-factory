import { describe, expect, test } from "bun:test";

import { createStatsCache } from "@/client/features/stats/lib/stats-cache";
import type { StatsRange } from "@/client/features/stats/lib/stats-period";

const RANGE: StatsRange = {
  since: "2026-11-16",
  until: "2026-12-13",
  by: "day",
};

// 呼ばれた回数を数える読み込み。呼ばれるたびに、別の値を返す。
function counter() {
  const state = { calls: 0 };
  return {
    state,
    read: (range: StatsRange) => {
      state.calls += 1;
      return Promise.resolve({ range, call: state.calls });
    },
  };
}

function setup(start = 1_000_000) {
  const clock = { now: start };
  const cache = createStatsCache<{ range: StatsRange; call: number }>({
    ttlMs: 60_000,
    now: () => clock.now,
  });
  return { clock, cache, ...counter() };
}

describe("createStatsCache", () => {
  test("reads the first time", async () => {
    const { cache, read, state } = setup();
    await cache.load(RANGE, read);
    expect(state.calls).toBe(1);
  });

  test("answers the same range again without a request while it is young", async () => {
    const { cache, read, state, clock } = setup();
    await cache.load(RANGE, read);
    clock.now += 59_000;
    await cache.load(RANGE, read);
    expect(state.calls).toBe(1);
  });

  test("returns the same result it kept", async () => {
    const { cache, read, clock } = setup();
    const first = await cache.load(RANGE, read);
    clock.now += 10_000;
    expect(await cache.load(RANGE, read)).toBe(first);
  });

  test("reads again once the result is 60 seconds old", async () => {
    const { cache, read, state, clock } = setup();
    await cache.load(RANGE, read);
    clock.now += 60_000;
    await cache.load(RANGE, read);
    expect(state.calls).toBe(2);
  });

  test.each([
    ["since", { ...RANGE, since: "2026-11-17" }],
    ["until", { ...RANGE, until: "2026-12-14" }],
    ["by", { ...RANGE, by: "week" as const }],
    ["product", { ...RANGE, product: "none" }],
    ["repository", { ...RANGE, repository: "a/b" }],
  ])("always reads a range that differs in %s", async (_case, other) => {
    const { cache, read, state } = setup();
    await cache.load(RANGE, read);
    await cache.load(other, read);
    expect(state.calls).toBe(2);
  });

  test("still knows a range after another one was read", async () => {
    const { cache, read, state } = setup();
    await cache.load(RANGE, read);
    await cache.load({ ...RANGE, by: "week" }, read);
    await cache.load(RANGE, read);
    expect(state.calls).toBe(2);
  });

  test("keeps every condition that was read within the minute", async () => {
    const { cache, read, state, clock } = setup();
    const queries = ["a/1", "a/2", "a/3", "a/4", "a/5", "a/6"].map(
      (repository) => ({ ...RANGE, repository }),
    );
    for (const query of queries) await cache.load(query, read);
    clock.now += 59_000;
    for (const query of queries) await cache.load(query, read);
    expect(state.calls).toBe(6);
  });

  test("reads every condition again after the minute", async () => {
    const { cache, read, state, clock } = setup();
    const queries = [RANGE, { ...RANGE, product: "none" }];
    for (const query of queries) await cache.load(query, read);
    clock.now += 60_000;
    for (const query of queries) await cache.load(query, read);
    expect(state.calls).toBe(4);
  });

  test("does not keep a failed read", async () => {
    const { cache, clock } = setup();
    const failing = () => Promise.reject(new Error("down"));
    await cache.load(RANGE, failing).catch(() => undefined);
    clock.now += 1_000;
    const { read, state } = counter();
    await cache.load(RANGE, read);
    expect(state.calls).toBe(1);
  });

  test("passes a failure on to the caller", async () => {
    const { cache } = setup();
    const failing = () => Promise.reject(new Error("down"));
    const error = await cache
      .load(RANGE, failing)
      .catch((cause: unknown) => cause);
    expect(error).toEqual(new Error("down"));
  });

  test("keeps the earlier result when a later read of another range fails", async () => {
    const { cache, read, state, clock } = setup();
    await cache.load(RANGE, read);
    await cache
      .load({ ...RANGE, by: "week" }, () => Promise.reject(new Error("down")))
      .catch(() => undefined);
    clock.now += 1_000;
    await cache.load(RANGE, read);
    expect(state.calls).toBe(1);
  });
});
