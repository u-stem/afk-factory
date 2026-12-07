import { describe, expect, test } from "bun:test";

import type { Factory } from "@/shared/api-types";
import { attentionText } from "@/shared/attention-text";
import { idleStatus } from "@/shared/idle-status";

// 東京の 2026年12月7日 12:30。
const NOW = new Date("2026-12-07T03:30:00.000Z");
const TOKYO = "Asia/Tokyo";

function idleFactory(overrides: Partial<Factory> = {}): Factory {
  return {
    settings: {
      autoRun: true,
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
      "above the usage threshold",
      {
        idleReason: "usage_threshold",
        usage: {
          status: "allowed",
          resetsAt: null,
          fiveHourUtilization: 0.9,
          fiveHourResetsAt: "2026-12-07T08:00:00.000Z",
        },
      },
      "5時間の枠の残りを取っておくため、17:00 まで待ちます",
      "waiting",
    ],
    [
      "above the usage threshold without a reset",
      { idleReason: "usage_threshold" },
      "5時間の枠の残りを取っておくため、待っています",
      "waiting",
    ],
    [
      "review backlog",
      { idleReason: "review_backlog", inReviewCount: 3 },
      "確認待ちが 3 件あるため、待っています",
      "action",
    ],
    [
      "gh not logged in",
      { idleReason: "gh_not_logged_in" },
      "gh にログインしてください",
      "action",
    ],
    [
      "gitleaks missing",
      { idleReason: "leak_scanner_missing" },
      "gitleaks を入れてください",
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
      "GitHub の答えを読めませんでした",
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
      "GitHub につながりません",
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
  ])("tells the reason (%s)", (_case, overrides, text, tone) => {
    expect(idleStatus(idleFactory(overrides), NOW, TOKYO)).toEqual({
      text,
      tone,
    });
  });

  test.each([
    ["busy", "busy"],
    ["nothing to start", "nothing_to_start"],
    ["not logged in", "not_logged_in"],
    ["login expired", "login_expired"],
    ["auto run off", "auto_run_off"],
    ["no reason", null],
  ] as const)("tells nothing (%s)", (_case, idleReason) => {
    expect(idleStatus(idleFactory({ idleReason }), NOW, TOKYO)).toBeNull();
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
    ["gh not logged in", "gh_not_logged_in"],
    ["gitleaks missing", "leak_scanner_missing"],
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
