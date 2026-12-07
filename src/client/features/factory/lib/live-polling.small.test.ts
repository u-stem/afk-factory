import { describe, expect, test } from "bun:test";

import type { Factory } from "@/client/features/factory/api/factory-api";
import {
  LIVE_POLLING_INTERVAL_MS,
  livePollingInterval,
  REVIEW_POLLING_INTERVAL_MS,
} from "@/client/features/factory/lib/live-polling";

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
    preparing: null,
    idleReason: null,
    inReviewCount: 0,
    preparationsInReview: 0,
    pausedCount: 0,
    configsUnread: false,
    usageLimitEndsAt: null,
    fixLimit: 2,
    blocked: [],
    attention: [],
    ...overrides,
  };
}

describe("livePollingInterval", () => {
  test("does not poll before the factory has been read", () => {
    expect(livePollingInterval(null)).toBeNull();
  });

  test("does not poll while nothing is in progress", () => {
    expect(livePollingInterval(idleFactory())).toBeNull();
  });

  test.each([
    [
      "auto run is on",
      { settings: { ...idleFactory().settings, autoRun: true } },
    ],
    ["a run is in progress", { running: true }],
    ["an item is paused", { pausedCount: 1 }],
    ["a config file has not been read yet", { configsUnread: true }],
  ])("polls fast when %s", (_case, overrides) => {
    expect(livePollingInterval(idleFactory(overrides))).toBe(
      LIVE_POLLING_INTERVAL_MS,
    );
  });

  test.each([
    ["an item is waiting for review", { inReviewCount: 1 }],
    [
      "a preparation pull request is waiting for review",
      { preparationsInReview: 1 },
    ],
  ])("polls slowly when only %s", (_case, overrides) => {
    expect(livePollingInterval(idleFactory(overrides))).toBe(
      REVIEW_POLLING_INTERVAL_MS,
    );
  });

  test("polls fast when a run is in progress and an item is waiting for review", () => {
    expect(
      livePollingInterval(idleFactory({ running: true, inReviewCount: 1 })),
    ).toBe(LIVE_POLLING_INTERVAL_MS);
  });

  test("polls slower than the fast cadence for review", () => {
    expect(REVIEW_POLLING_INTERVAL_MS).toBeGreaterThan(
      LIVE_POLLING_INTERVAL_MS,
    );
  });
});
