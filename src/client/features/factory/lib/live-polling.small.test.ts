import { describe, expect, test } from "bun:test";

import type { Factory } from "@/client/features/factory/api/factory-api";
import { shouldPoll } from "@/client/features/factory/lib/live-polling";

// 何も動いていないファクトリー。テストごとに、見たい項目だけを上書きする。
function idleFactory(overrides: Partial<Factory> = {}): Factory {
  return {
    settings: {
      autoRun: false,
      timeLimitMinutes: 30,
      budgetUsd: 5,
      usageThresholdPercent: 80,
      reviewBacklogLimit: 3,
    },
    login: { loggedIn: true, expiresAt: null, command: "claude auth login" },
    usage: null,
    running: null,
    idleReason: null,
    inReviewCount: 0,
    fixLimit: 2,
    blocked: [],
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
      {
        settings: {
          autoRun: true,
          timeLimitMinutes: 30,
          budgetUsd: 5,
          usageThresholdPercent: 80,
          reviewBacklogLimit: 3,
        },
      },
    ],
    ["a run is in progress", { running: { id: "a", number: 1, title: "t" } }],
    ["an item is waiting for review", { inReviewCount: 1 }],
  ])("polls when %s", (_case, overrides) => {
    expect(shouldPoll(idleFactory(overrides))).toBe(true);
  });
});
