import { describe, expect, test } from "bun:test";

import type { Factory } from "@/client/features/factory/api/factory-api";
import {
  factoryStatusLine,
  type StatusLine,
} from "@/client/features/factory/lib/factory-status-line";

// 時刻は、実行する場所の時間帯で組み立てる。書き出す文字も同じ時間帯のものなので、どの時間帯でも同じ結果になる。
const NOW = new Date(2026, 11, 4, 8, 30);
const LATER_TODAY = new Date(2026, 11, 4, 9, 5).toISOString();
const TOMORROW = new Date(2026, 11, 5, 9, 5).toISOString();
const IN_THREE_DAYS = new Date(2026, 11, 7, 8, 30).toISOString();
const TO_SETTINGS = { to: "/settings" } as const;

// 何も動いていない、ログイン済みのファクトリー。テストごとに、見たい項目だけを上書きする。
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
    pausedCount: 0,
    usageLimitEndsAt: null,
    fixLimit: 2,
    blocked: [],
    ...overrides,
  };
}

function autoRunning(overrides: Partial<Factory>): Factory {
  const base = idleFactory();
  return {
    ...base,
    settings: { ...base.settings, autoRun: true },
    ...overrides,
  };
}

function usage(overrides: Partial<NonNullable<Factory["usage"]>>) {
  return {
    status: "rejected",
    resetsAt: null,
    fiveHourUtilization: null,
    fiveHourResetsAt: null,
    ...overrides,
  };
}

const RUNNING = { id: "0190-item", number: 12, title: "ログインを直す" };

const LINE_CASES: readonly (readonly [string, Factory, StatusLine])[] = [
  [
    "not logged in",
    idleFactory({
      login: { loggedIn: false, expiresAt: null, command: "claude" },
    }),
    { text: "claude にログインしてください", link: TO_SETTINGS },
  ],
  [
    "the login has expired",
    idleFactory({
      login: {
        loggedIn: true,
        expiresAt: new Date(2026, 11, 4, 8, 0).toISOString(),
        command: "claude",
      },
    }),
    { text: "claude のログインの期限が切れました", link: TO_SETTINGS },
  ],
  [
    "an item is running",
    idleFactory({ running: RUNNING }),
    {
      text: "進行中: #12 ログインを直す",
      link: { to: "/items/$id", id: "0190-item" },
    },
  ],
  [
    "the usage threshold is reached and the window reset is known",
    autoRunning({
      idleReason: "usage_threshold",
      usage: usage({ fiveHourResetsAt: LATER_TODAY }),
    }),
    {
      text: "枠の残りを取っておくため、9:05 まで待ちます",
      link: null,
    },
  ],
  [
    "the usage threshold is reached and the window reset is unknown",
    autoRunning({ idleReason: "usage_threshold", usage: usage({}) }),
    { text: "枠の残りを取っておくため、待っています", link: null },
  ],
  [
    "the usage threshold is reached and no usage is known",
    autoRunning({ idleReason: "usage_threshold" }),
    { text: "枠の残りを取っておくため、待っています", link: null },
  ],
  [
    "gh is not logged in",
    autoRunning({ idleReason: "gh_not_logged_in" }),
    { text: "gh にログインしてください", link: null },
  ],
  [
    "reviews are backed up",
    autoRunning({ idleReason: "review_backlog", inReviewCount: 3 }),
    { text: "確認待ちが 3 件あるため、待っています", link: null },
  ],
  [
    "the login expires within 7 days",
    idleFactory({
      login: { loggedIn: true, expiresAt: IN_THREE_DAYS, command: "claude" },
    }),
    {
      text: "claude のログインの期限が 12月7日 に切れます",
      link: TO_SETTINGS,
    },
  ],
];

describe("factoryStatusLine", () => {
  test("shows nothing when nothing needs saying", () => {
    expect(factoryStatusLine(idleFactory(), NOW)).toBeNull();
  });

  test.each(LINE_CASES)(
    "shows the line when %s",
    (_case, factory, expected) => {
      expect(factoryStatusLine(factory, NOW)).toEqual(expected);
    },
  );

  test.each([
    ["today", LATER_TODAY, "利用の上限に達しました。9:05 に再開します。"],
    [
      "another day",
      TOMORROW,
      "利用の上限に達しました。12月5日 9:05 に再開します。",
    ],
    ["no time", null, "利用の上限に達しました"],
  ] as const)("says when the usage limit lifts (%s)", (_case, endsAt, text) => {
    expect(
      factoryStatusLine(
        autoRunning({ idleReason: "usage_limited", usageLimitEndsAt: endsAt }),
        NOW,
      ),
    ).toEqual({ text, link: null });
  });

  test("takes the end of the usage limit from the server, not the last report", () => {
    const factory = autoRunning({
      idleReason: "usage_limited",
      usage: usage({ resetsAt: LATER_TODAY }),
      usageLimitEndsAt: null,
    });

    expect(factoryStatusLine(factory, NOW)?.text).toBe(
      "利用の上限に達しました",
    );
  });

  test("says nothing about the usage limit while auto run is off", () => {
    const factory = idleFactory({
      idleReason: "usage_limited",
      usageLimitEndsAt: LATER_TODAY,
    });

    expect(factoryStatusLine(factory, NOW)).toBeNull();
  });

  test("ignores the idle reason while auto run is off", () => {
    const factory = idleFactory({ idleReason: "review_backlog" });

    expect(factoryStatusLine(factory, NOW)).toBeNull();
  });

  test("ignores idle reasons that need no words", () => {
    const factory = autoRunning({ idleReason: "nothing_to_start" });

    expect(factoryStatusLine(factory, NOW)).toBeNull();
  });

  test("puts the login problem before a running item", () => {
    const factory = idleFactory({
      running: RUNNING,
      login: { loggedIn: false, expiresAt: null, command: "claude" },
    });

    expect(factoryStatusLine(factory, NOW)?.text).toBe(
      "claude にログインしてください",
    );
  });

  test("puts a running item before an idle reason", () => {
    const factory = autoRunning({
      running: RUNNING,
      idleReason: "review_backlog",
      inReviewCount: 3,
    });

    expect(factoryStatusLine(factory, NOW)?.text).toBe(
      "進行中: #12 ログインを直す",
    );
  });

  test("puts an idle reason before the expiry warning", () => {
    const factory = autoRunning({
      idleReason: "gh_not_logged_in",
      login: { loggedIn: true, expiresAt: IN_THREE_DAYS, command: "claude" },
    });

    expect(factoryStatusLine(factory, NOW)?.text).toBe(
      "gh にログインしてください",
    );
  });
});
