import { describe, expect, test } from "bun:test";

import type { Factory } from "@/client/features/factory/api/factory-api";
import { shouldPoll } from "@/client/features/factory/lib/live-polling";

// 何も動いていないファクトリー。テストごとに、見たい項目だけを上書きする。
function idleFactory(overrides: Partial<Factory> = {}): Factory {
  return {
    settings: {
      autoRun: false,
      keepAwake: true,
      timeLimitMinutes: 30,
      budgetUsd: 5,
      readOnlyTimeLimitMinutes: 10,
      readOnlyBudgetUsd: 2,
      usageThresholdPercent: 80,
      reviewBacklogLimit: 3,
    },
    login: { loggedIn: true, expiresAt: null, command: "claude auth login" },
    usage: null,
    running: false,
    idleReason: null,
    inReviewCount: 0,
    preparationsInReview: 0,
    pausedCount: 0,
    usageLimitEndsAt: null,
    fixLimit: 2,
    blocked: [],
    attention: [],
    ...overrides,
  };
}

describe("shouldPoll", () => {
  test("does not poll before the factory has been read", () => {
    expect(shouldPoll(null)).toBe(false);
  });

  test("does not poll while nothing is in progress", () => {
    expect(shouldPoll(idleFactory())).toBe(false);
  });

  test.each([
    [
      "auto run is on",
      { settings: { ...idleFactory().settings, autoRun: true } },
    ],
    ["a run is in progress", { running: true }],
    ["an item is waiting for review", { inReviewCount: 1 }],
    [
      "a preparation pull request is waiting for review",
      { preparationsInReview: 1 },
    ],
    ["an item is paused", { pausedCount: 1 }],
  ])("polls when %s", (_case, overrides) => {
    expect(shouldPoll(idleFactory(overrides))).toBe(true);
  });
});
