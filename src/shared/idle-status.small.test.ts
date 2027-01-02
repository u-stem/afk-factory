import { describe, expect, test } from "bun:test";

import type { Factory } from "@/shared/api-types";
import { attentionText } from "@/shared/attention-text";
import { COUNT_LIMIT_DEFAULTS } from "@/shared/count-limits.test-support";
import { idleStatus } from "@/shared/idle-status";
import { LIMIT_DEFAULTS } from "@/shared/stage-limits.test-support";

// 東京の 2026年12月7日 12:30。
const NOW = new Date("2026-12-07T03:30:00.000Z");
const TOKYO = "Asia/Tokyo";

function idleFactory(overrides: Partial<Factory> = {}): Factory {
  return {
    settings: {
      autoRun: true,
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

describe("idleStatus", () => {
  test.each<[string, Partial<Factory>, string, "action" | "waiting"]>([
    [
      "usage limited",
      {
        idleReason: "usage_limited",
        usageLimitEndsAt: "2026-12-07T06:00:00.000Z",
      },
      "利用の上限に達しました。15:00 に再開します。",
      "waiting",
    ],
    [
      "usage limited without an end",
      { idleReason: "usage_limited" },
      "利用の上限に達しました",
      "waiting",
    ],
    [
      "usage limited by a named window",
      {
        idleReason: "usage_limited",
        usageLimitEndsAt: "2026-12-07T06:00:00.000Z",
        usage: {
          status: "rejected",
          resetsAt: "2026-12-07T06:00:00.000Z",
          limitType: "seven_day",
          windows: [],
        },
      },
      "週の枠の上限に達しました。15:00 に再開します。",
      "waiting",
    ],
    [
      "usage limited by a named window without an end",
      {
        idleReason: "usage_limited",
        usage: {
          status: "rejected",
          resetsAt: "2026-12-07T06:00:00.000Z",
          limitType: "five_hour",
          windows: [],
        },
      },
      "利用の上限に達しました",
      "waiting",
    ],
    [
      "usage limited by a named window that does not decide the resume time",
      {
        idleReason: "usage_limited",
        usageLimitEndsAt: "2026-12-10T06:00:00.000Z",
        usage: {
          status: "rejected",
          resetsAt: "2026-12-07T06:00:00.000Z",
          limitType: "five_hour",
          windows: [],
        },
      },
      "利用の上限に達しました。12月10日 15:00 に再開します。",
      "waiting",
    ],
    [
      "usage limited by a named window without a reset time",
      {
        idleReason: "usage_limited",
        usageLimitEndsAt: "2026-12-07T06:00:00.000Z",
        usage: {
          status: "rejected",
          resetsAt: null,
          limitType: "five_hour",
          windows: [],
        },
      },
      "利用の上限に達しました。15:00 に再開します。",
      "waiting",
    ],
    [
      "usage limited while the last event was not a rejection",
      {
        idleReason: "usage_limited",
        usageLimitEndsAt: "2026-12-07T06:00:00.000Z",
        usage: {
          status: "allowed",
          resetsAt: "2026-12-07T06:00:00.000Z",
          limitType: "five_hour",
          windows: [],
        },
      },
      "利用の上限に達しました。15:00 に再開します。",
      "waiting",
    ],
    [
      "usage limited without a known window",
      {
        idleReason: "usage_limited",
        usageLimitEndsAt: "2026-12-07T06:00:00.000Z",
        usage: {
          status: "rejected",
          resetsAt: "2026-12-07T06:00:00.000Z",
          limitType: null,
          windows: [],
        },
      },
      "利用の上限に達しました。15:00 に再開します。",
      "waiting",
    ],
    [
      "above the five hour usage threshold",
      {
        idleReason: "usage_threshold",
        usageBlockingWindow: {
          key: "five_hour",
          utilization: 0.9,
          resetsAt: "2026-12-07T08:00:00.000Z",
        },
      },
      "5時間の枠の残りを取っておくため、17:00 まで待ちます",
      "waiting",
    ],
    [
      "above the weekly usage threshold",
      {
        idleReason: "usage_threshold",
        usageBlockingWindow: {
          key: "seven_day",
          utilization: 0.95,
          resetsAt: "2026-12-10T08:00:00.000Z",
        },
      },
      "週の枠の残りを取っておくため、12月10日 17:00 まで待ちます",
      "waiting",
    ],
    [
      "above the usage threshold without a window",
      { idleReason: "usage_threshold" },
      "利用の枠の残りを取っておくため、待っています",
      "waiting",
    ],
    [
      "review backlog",
      { idleReason: "review_backlog", inReviewCount: 3 },
      "PR の確認待ちが3件あるため待っています",
      "action",
    ],
    [
      "review backlog with stops that wait for input",
      { idleReason: "review_backlog", inReviewCount: 2, awaitingInputCount: 1 },
      "PR の確認待ちが2件、入力待ちが1件あるため待っています",
      "action",
    ],
    [
      "review backlog of stops only",
      { idleReason: "review_backlog", inReviewCount: 0, awaitingInputCount: 3 },
      "入力待ちが3件あるため待っています",
      "action",
    ],
    [
      "gh not logged in",
      { idleReason: "gh_not_logged_in" },
      "gh にログインしてください",
      "action",
    ],
    [
      "betterleaks missing",
      { idleReason: "leak_scanner_missing" },
      "betterleaks を入れてください",
      "action",
    ],
    [
      "gh missing",
      { idleReason: "gh_missing" },
      "gh が見つかりません",
      "action",
    ],
    [
      "gh unexpected",
      { idleReason: "gh_unexpected" },
      "GitHub の応答を読み取れませんでした",
      "action",
    ],
    [
      "gh timeout",
      { idleReason: "gh_timeout" },
      "GitHub に問い合わせられません（時間切れ）",
      "waiting",
    ],
    [
      "gh network",
      { idleReason: "gh_network" },
      "GitHub に接続できません",
      "waiting",
    ],
    [
      "gh rate limited",
      { idleReason: "gh_rate_limited" },
      "GitHub への問い合わせの回数が上限に達しました",
      "waiting",
    ],
    [
      "gh token rejected",
      { idleReason: "gh_token_rejected" },
      "GH_TOKEN または GITHUB_TOKEN のトークンを GitHub が受け付けませんでした",
      "action",
    ],
    [
      "waiting for an automatic update",
      {
        idleReason: "update_pending",
        update: {
          kind: "available",
          tag: "v0.69.0",
          blocker: null,
          automatic: true,
        },
      },
      "新しいバージョン（v0.69.0）に更新するため、動いている作業が終わるまで着手を控えています",
      "waiting",
    ],
    [
      "waiting for an automatic update whose version is not shown",
      { idleReason: "update_pending" },
      "新しいバージョンに更新するため、動いている作業が終わるまで着手を控えています",
      "waiting",
    ],
  ])("tells the reason (%s)", (_case, overrides, text, tone) => {
    expect(idleStatus(idleFactory(overrides), NOW, TOKYO)).toEqual({
      text,
      tone,
    });
  });

  test.each([
    ["held", "held"],
    ["busy", "busy"],
    ["nothing to start", "nothing_to_start"],
    ["not logged in", "not_logged_in"],
    ["login expired", "login_expired"],
    ["auto run off", "auto_run_off"],
    ["no reason", null],
  ] as const)("tells nothing (%s)", (_case, idleReason) => {
    expect(idleStatus(idleFactory({ idleReason }), NOW, TOKYO)).toBeNull();
  });

  test("tells the wait for an automatic update even while auto-run is off", () => {
    const base = idleFactory({ idleReason: "update_pending" });
    const off = { ...base, settings: { ...base.settings, autoRun: false } };

    expect(idleStatus(off, NOW, TOKYO)).toEqual({
      text: "新しいバージョンに更新するため、動いている作業が終わるまで着手を控えています",
      tone: "waiting",
    });
  });

  test("tells nothing while auto-run is off", () => {
    const base = idleFactory({ idleReason: "gh_missing" });
    const off = { ...base, settings: { ...base.settings, autoRun: false } };

    expect(idleStatus(off, NOW, TOKYO)).toBeNull();
  });

  test("writes the release time in the given time zone", () => {
    const state = idleFactory({
      idleReason: "usage_limited",
      usageLimitEndsAt: "2026-12-07T06:00:00.000Z",
    });

    expect(idleStatus(state, NOW, "UTC")?.text).toBe(
      "利用の上限に達しました。6:00 に再開します。",
    );
  });
});

// ブラウザの通知の題は、ファクトリーの知らせの文と同じにする(docs/ui/principles.md の「通知」)。
describe("idleStatus and the notification title", () => {
  test.each([
    ["codex not logged in", "codex_not_logged_in"],
    ["gh not logged in", "gh_not_logged_in"],
    ["betterleaks missing", "leak_scanner_missing"],
    ["gh missing", "gh_missing"],
    ["gh unexpected", "gh_unexpected"],
    ["gh token rejected", "gh_token_rejected"],
  ] as const)("says the same as the notification (%s)", (_case, reason) => {
    const title = attentionText({
      key: "a",
      kind: "start_blocked",
      reason,
    }).title;

    expect(
      idleStatus(idleFactory({ idleReason: reason }), NOW, TOKYO)?.text,
    ).toBe(title);
  });

  test("says the same for a full review backlog", () => {
    const title = attentionText({
      key: "a",
      kind: "review_backlog",
      inReviewCount: 3,
      awaitingInputCount: 0,
      gateReviewCount: 0,
    }).title;

    expect(
      idleStatus(
        idleFactory({ idleReason: "review_backlog", inReviewCount: 3 }),
        NOW,
        TOKYO,
      )?.text,
    ).toBe(title);
  });
});
