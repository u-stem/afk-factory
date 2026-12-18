import { describe, expect, test } from "bun:test";

import { ACTIVITY_WINDOW_MS } from "@/client/lib/notification-activity";
import {
  ARRIVAL_WINDOW_MS,
  AUTO_RELOAD_CAP,
  AUTO_RELOAD_CAP_WINDOW_MS,
  AUTO_RELOAD_GAP_MS,
  type AutoReloadRecord,
  HIDDEN_GRACE_MS,
  NO_AUTO_RELOADS,
  planAutoReload,
  reloadPlan,
  type ReloadState,
  trackScreenVersion,
} from "@/client/lib/outdated-screen";

describe("trackScreenVersion", () => {
  test.each([
    ["the first read gives the baseline", null, "a1", "a1", false],
    ["the same commit is not outdated", "a1", "a1", "a1", false],
    ["a different commit is outdated", "a1", "b2", "a1", true],
    ["a read without a commit is not a conclusion", "a1", null, "a1", false],
    ["nothing read yet stays without a baseline", null, null, null, false],
    ["going back to the baseline is not outdated", "a1", "a1", "a1", false],
  ])("%s", (_case, baseline, current, nextBaseline, outdated) => {
    expect(trackScreenVersion(baseline, current)).toEqual({
      baseline: nextBaseline,
      outdated,
    });
  });

  test("is outdated after a newer commit and not after the commit is back", () => {
    const outdated = trackScreenVersion("a1", "b2").outdated;
    const back = trackScreenVersion("a1", "a1").outdated;
    expect([outdated, back]).toEqual([true, false]);
  });
});

// 人の手が空いていて、見えているタブで、古い画面。状態ごとに、見たい項目だけを上書きする。
const FREE: ReloadState = {
  outdated: true,
  hidden: false,
  justArrived: false,
  overlayOpen: false,
  editing: false,
  selecting: false,
  dirty: false,
  idleMs: 0,
};

// 状態の上書きと、期待する答えの組。
const PLAN_CASES: readonly (readonly [
  string,
  Partial<ReloadState>,
  "reload" | "wait",
])[] = [
  [
    "the screen is not outdated",
    { outdated: false, hidden: true, idleMs: 1e9 },
    "wait",
  ],
  [
    "the screen is not outdated and the tab just came back",
    { outdated: false, justArrived: true },
    "wait",
  ],
  ["a visible tab was touched a moment ago", {}, "wait"],
  [
    "a visible tab is idle just short of the limit",
    { idleMs: ACTIVITY_WINDOW_MS - 1 },
    "wait",
  ],
  [
    "a visible tab is idle for the limit",
    { idleMs: ACTIVITY_WINDOW_MS },
    "reload",
  ],
  [
    "a hidden tab was touched a moment ago",
    { hidden: true, idleMs: 0 },
    "wait",
  ],
  [
    "a hidden tab is idle just short of the grace",
    { hidden: true, idleMs: HIDDEN_GRACE_MS - 1 },
    "wait",
  ],
  [
    "a hidden tab is idle for the grace",
    { hidden: true, idleMs: HIDDEN_GRACE_MS },
    "reload",
  ],
  [
    "a hidden tab with an overlay open is idle",
    { hidden: true, idleMs: 1e9, overlayOpen: true },
    "wait",
  ],
  [
    "a hidden tab with a focused field is idle",
    { hidden: true, idleMs: 1e9, editing: true },
    "wait",
  ],
  [
    "a hidden tab with a selection is idle",
    { hidden: true, idleMs: 1e9, selecting: true },
    "wait",
  ],
  [
    "a hidden tab with unsaved input is idle",
    { hidden: true, idleMs: 1e9, dirty: true },
    "wait",
  ],
  [
    "a tab just came back and nothing blocks",
    { justArrived: true, idleMs: 0 },
    "reload",
  ],
  [
    "a tab just came back with an overlay open",
    { justArrived: true, overlayOpen: true },
    "wait",
  ],
  [
    "a tab just came back with a focused field",
    { justArrived: true, editing: true },
    "wait",
  ],
  [
    "a tab just came back with a selection",
    { justArrived: true, selecting: true },
    "wait",
  ],
  [
    "a tab just came back with unsaved input",
    { justArrived: true, dirty: true },
    "wait",
  ],
  [
    "a visible tab is idle but an overlay is open",
    { idleMs: ACTIVITY_WINDOW_MS, overlayOpen: true },
    "wait",
  ],
  [
    "a visible tab is idle but a field has focus",
    { idleMs: ACTIVITY_WINDOW_MS, editing: true },
    "wait",
  ],
  [
    "a visible tab is idle but a selection exists",
    { idleMs: ACTIVITY_WINDOW_MS, selecting: true },
    "wait",
  ],
  [
    "a visible tab is idle but input is unsaved",
    { idleMs: ACTIVITY_WINDOW_MS, dirty: true },
    "wait",
  ],
];

describe("reloadPlan", () => {
  test.each(PLAN_CASES)(
    "waits or reloads when %s",
    (_case, overrides, expected) => {
      expect(reloadPlan({ ...FREE, ...overrides })).toBe(expected);
    },
  );

  test("keeps the arrival window shorter than the idle wait", () => {
    expect(ARRIVAL_WINDOW_MS).toBeLessThan(ACTIVITY_WINDOW_MS);
  });
});

const T0 = 10_000_000;

function record(...times: number[]): AutoReloadRecord {
  return { times, stopped: false };
}

describe("planAutoReload", () => {
  test("allows the first reload and records its time", () => {
    expect(planAutoReload(NO_AUTO_RELOADS, T0)).toEqual({
      allowed: true,
      next: record(T0),
    });
  });

  test("blocks a reload right after one", () => {
    expect(
      planAutoReload(record(T0), T0 + AUTO_RELOAD_GAP_MS - 1).allowed,
    ).toBe(false);
  });

  test("keeps the record when it blocks a reload right after one", () => {
    expect(planAutoReload(record(T0), T0 + 1).next).toEqual(record(T0));
  });

  test("allows a reload one gap after the last", () => {
    expect(planAutoReload(record(T0), T0 + AUTO_RELOAD_GAP_MS).allowed).toBe(
      true,
    );
  });

  test("adds the time to the earlier ones", () => {
    const later = T0 + AUTO_RELOAD_GAP_MS;
    expect(planAutoReload(record(T0), later).next).toEqual(record(T0, later));
  });

  test("blocks when the clock went back", () => {
    expect(planAutoReload(record(T0), T0 - 1000).allowed).toBe(false);
  });

  test("stops at the cap within the window", () => {
    const times = Array.from(
      { length: AUTO_RELOAD_CAP },
      (_, index) => T0 + index * AUTO_RELOAD_GAP_MS,
    );
    const now = T0 + AUTO_RELOAD_CAP * AUTO_RELOAD_GAP_MS;
    expect(planAutoReload(record(...times), now)).toEqual({
      allowed: false,
      next: { times, stopped: true },
    });
  });

  test("forgets reloads older than the window", () => {
    const times = Array.from(
      { length: AUTO_RELOAD_CAP },
      (_, index) => T0 + index * AUTO_RELOAD_GAP_MS,
    );
    const now = T0 + AUTO_RELOAD_CAP_WINDOW_MS + 3 * AUTO_RELOAD_GAP_MS;
    expect(planAutoReload(record(...times), now).allowed).toBe(true);
  });

  test("drops the old times from the next record", () => {
    const now = T0 + AUTO_RELOAD_CAP_WINDOW_MS;
    expect(planAutoReload(record(T0), now).next).toEqual(record(now));
  });

  test("stays stopped", () => {
    const stopped: AutoReloadRecord = { times: [], stopped: true };
    expect(planAutoReload(stopped, T0 + 1e9)).toEqual({
      allowed: false,
      next: stopped,
    });
  });
});
