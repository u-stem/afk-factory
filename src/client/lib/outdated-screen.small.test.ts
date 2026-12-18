import { describe, expect, test } from "bun:test";

import {
  AUTO_RELOAD_GAP_MS,
  mayReloadAutomatically,
  OUTDATED_IDLE_MS,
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
  ])("%s", (_case, baseline, current, nextBaseline, outdated) => {
    expect(trackScreenVersion(baseline, current)).toEqual({
      baseline: nextBaseline,
      outdated,
    });
  });
});

const FREE: ReloadState = {
  outdated: true,
  hidden: false,
  overlayOpen: false,
  editing: false,
  dirty: false,
  idleMs: 0,
};

// 状態の上書きと、期待する答えの組。
const PLAN_CASES: readonly (readonly [
  string,
  Partial<ReloadState>,
  "reload" | "wait",
])[] = [
  ["the screen is not outdated", { outdated: false, hidden: true }, "wait"],
  ["hands are busy and the tab is visible", {}, "wait"],
  [
    "the tab is visible and idle just short of the limit",
    { idleMs: OUTDATED_IDLE_MS - 1 },
    "wait",
  ],
  [
    "the tab is visible and idle for the limit",
    { idleMs: OUTDATED_IDLE_MS },
    "reload",
  ],
  ["the tab is hidden and nothing blocks", { hidden: true }, "reload"],
  [
    "the tab is hidden but an overlay is open",
    { hidden: true, overlayOpen: true },
    "wait",
  ],
  [
    "the tab is hidden but a field has focus",
    { hidden: true, editing: true },
    "wait",
  ],
  [
    "the tab is hidden but a field holds unsaved text",
    { hidden: true, dirty: true },
    "wait",
  ],
  [
    "idle for the limit but an overlay is open",
    { idleMs: OUTDATED_IDLE_MS, overlayOpen: true },
    "wait",
  ],
  [
    "idle for the limit but a field has focus",
    { idleMs: OUTDATED_IDLE_MS, editing: true },
    "wait",
  ],
  [
    "idle for the limit but a field holds unsaved text",
    { idleMs: OUTDATED_IDLE_MS, dirty: true },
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
});

describe("mayReloadAutomatically", () => {
  test.each([
    ["never reloaded before", null, 1_000_000, true],
    [
      "the last reload was a moment ago",
      1_000_000,
      1_000_000 + AUTO_RELOAD_GAP_MS - 1,
      false,
    ],
    [
      "the last reload was one gap ago",
      1_000_000,
      1_000_000 + AUTO_RELOAD_GAP_MS,
      true,
    ],
    ["the clock went back", 1_000_000, 999_000, false],
  ])("decides when %s", (_case, last, now, expected) => {
    expect(mayReloadAutomatically(last, now)).toBe(expected);
  });
});
