import { describe, expect, test } from "bun:test";

import type { Factory } from "@/client/features/factory/api/factory-api";
import {
  LIVE_POLLING_INTERVAL_MS,
  livePollingInterval,
  REVIEW_POLLING_INTERVAL_MS,
} from "@/client/features/factory/lib/live-polling";
import { COUNT_LIMIT_DEFAULTS } from "@/shared/count-limits.test-support";
import { LIMIT_DEFAULTS } from "@/shared/stage-limits.test-support";

// 何も動いていないファクトリー。テストごとに、見たい項目だけを上書きする。
function idleFactory(overrides: Partial<Factory> = {}): Factory {
  return {
    settings: {
      autoRun: false,
      keepAwake: true,
      issueIntake: false,
      pullRequestReview: false,
      pullRequestReviewPosting: false,
      reviewDraft: "others",
      reviewFindingFix: true,
      prePrReview: false,
      mergedAudit: false,
      mcpDocumentApproval: true,
      mcpResultAnswers: true,
      mcpWorkRequests: true,
      mcpGithubWrites: true,
      mcpWorkflowApproval: false,
      autoUpdate: false,
      autoUpdateIntervalHours: 3,
      timeLimitMinutes: 30,
      budgetUsd: 5,
      usageThresholdPercent: 80,
      weeklyUsageThresholdPercent: 90,
      reviewBacklogLimit: 3,
      parallelRuns: 1,
      parallelWrites: 1,
      parallelDockerRuns: 1,
      canceledWorkDays: 30,
      issueLabelPrefix: "afk",
      auditItemDestination: null,
      agentModel: null,
      agentEffort: null,
      reviewEffort: null,
      planModel: null,
      reviewModel: null,
      textModel: null,
      readinessModel: null,
      commitSignature:
        "Co-Authored-By: afktory <375400908+afktory@users.noreply.github.com>",
      ...LIMIT_DEFAULTS.values,
      ...COUNT_LIMIT_DEFAULTS,
    },
    issueLabelSuffix: "-agent",
    defaultCommitSignature:
      "Co-Authored-By: afktory <375400908+afktory@users.noreply.github.com>",
    limitDefaults: LIMIT_DEFAULTS,
    countLimitDefaults: COUNT_LIMIT_DEFAULTS,
    codexLogin: null,
    login: { loggedIn: true, expiresAt: null, command: "claude auth login" },
    usage: null,
    usageBlockingWindow: null,
    running: false,
    inFlight: false,
    hold: null,
    idleReason: null,
    inReviewCount: 0,
    pausedCount: 0,
    awaitingInputCount: 0,
    gateReviewCount: 0,
    inputQueuedCount: 0,
    configsUnread: false,
    usageLimitEndsAt: null,
    fixLimit: 2,
    blocked: [],
    attention: [],
    update: { kind: "not-service" },
    githubIntake: {
      issues: {
        enabled: false,
        reading: false,
        held: false,
        lastReadAt: null,
        failed: false,
        failures: [],
      },
      pullRequests: {
        enabled: false,
        reading: false,
        held: false,
        lastReadAt: null,
        failed: false,
        failures: [],
      },
    },
    away: null,
    checkablePullRequests: [],
    hasLastAway: false,
    scheduledChecks: "none",
    version: {
      commit: "cb88c214e5d7a3b0f1c2d3e4f5a6b7c8d9e0f1a2",
      tag: "v0.2.0",
    },
    ...overrides,
  };
}

// 画面の側に、読み直す理由がないとき。
const CALM = { itemSettling: false, stale: false };
const CLOSING = { itemSettling: true, stale: false };

describe("livePollingInterval", () => {
  test("does not poll before the factory has been read", () => {
    expect(livePollingInterval(null, CALM)).toBeNull();
  });

  test("does not poll while nothing is in progress", () => {
    expect(livePollingInterval(idleFactory(), CALM)).toBeNull();
  });

  test("polls often while the Issue of the open item is being closed", () => {
    expect([
      livePollingInterval(idleFactory(), CLOSING),
      livePollingInterval(idleFactory({ inReviewCount: 1 }), CLOSING),
      livePollingInterval(null, CLOSING),
    ]).toEqual([LIVE_POLLING_INTERVAL_MS, LIVE_POLLING_INTERVAL_MS, null]);
  });

  test.each<[string, Partial<Factory>]>([
    [
      "auto run is on",
      { settings: { ...idleFactory().settings, autoRun: true } },
    ],
    ["a run is in progress", { running: true }],
    ["a scheduled check is running", { scheduledChecks: "running" }],
    [
      "the person is away",
      {
        away: {
          id: "11111111-1111-4111-8111-111111111111",
          startedAt: "2026-12-20T09:00:00.000Z",
          turnsOffAutoRun: true,
          counts: { turns: 0, progress: 0 },
        },
      },
    ],
    ["an item is paused", { pausedCount: 1 }],
    [
      "the Issues are being read",
      {
        githubIntake: {
          issues: {
            enabled: true,
            reading: true,
            held: false,
            lastReadAt: null,
            failed: false,
            failures: [],
          },
          pullRequests: {
            enabled: false,
            reading: false,
            held: false,
            lastReadAt: null,
            failed: false,
            failures: [],
          },
        },
      },
    ],
    [
      "the pull requests are being read",
      {
        githubIntake: {
          issues: {
            enabled: false,
            reading: false,
            held: false,
            lastReadAt: null,
            failed: false,
            failures: [],
          },
          pullRequests: {
            enabled: true,
            reading: true,
            held: false,
            lastReadAt: null,
            failed: false,
            failures: [],
          },
        },
      },
    ],
    ["an answered stop waits for a slot", { inputQueuedCount: 1 }],
    ["a config file has not been read yet", { configsUnread: true }],
    [
      "new work is held for an update",
      { hold: { until: "2026-12-18T09:01:00.000Z" } },
    ],
    [
      "the server is still checking for a new release",
      { update: { kind: "checking" } },
    ],
    [
      "an update is reserved and waits for the work",
      { update: { kind: "waiting", tag: "v0.22.0" } },
    ],
    [
      "an update is in progress",
      { update: { kind: "updating", tag: "v0.22.0" } },
    ],
  ])("polls fast when %s", (_case, overrides) => {
    expect(livePollingInterval(idleFactory(overrides), CALM)).toBe(
      LIVE_POLLING_INTERVAL_MS,
    );
  });

  test.each<[string, Factory["update"]]>([
    ["current", { kind: "current" }],
    ["unknown", { kind: "unknown" }],
    ["not-service", { kind: "not-service" }],
    ["available", { kind: "available", tag: "v0.22.0", blocker: null }],
    [
      "failed",
      {
        kind: "failed",
        outcome: "refused",
        from: null,
        to: null,
        message: null,
        retry: null,
      },
    ],
  ])(
    "does not poll when the new release check ended as %s",
    (_name, update) => {
      expect(livePollingInterval(idleFactory({ update }), CALM)).toBeNull();
    },
  );

  test("does not poll for a stop that waits for an answer of a person", () => {
    expect(
      livePollingInterval(idleFactory({ awaitingInputCount: 1 }), CALM),
    ).toBeNull();
  });

  test("polls slowly when only an item is waiting for review", () => {
    expect(livePollingInterval(idleFactory({ inReviewCount: 1 }), CALM)).toBe(
      REVIEW_POLLING_INTERVAL_MS,
    );
  });

  test("polls slowly while a scheduled check waits for its time", () => {
    expect(
      livePollingInterval(idleFactory({ scheduledChecks: "waiting" }), CALM),
    ).toBe(REVIEW_POLLING_INTERVAL_MS);
  });

  test("polls fast when a run is in progress and an item is waiting for review", () => {
    expect(
      livePollingInterval(
        idleFactory({ running: true, inReviewCount: 1 }),
        CALM,
      ),
    ).toBe(LIVE_POLLING_INTERVAL_MS);
  });

  test("polls often while the screen shows old content", () => {
    expect(livePollingInterval(idleFactory(), { ...CALM, stale: true })).toBe(
      LIVE_POLLING_INTERVAL_MS,
    );
  });

  test("polls slower than the fast cadence for review", () => {
    expect(REVIEW_POLLING_INTERVAL_MS).toBeGreaterThan(
      LIVE_POLLING_INTERVAL_MS,
    );
  });
});
