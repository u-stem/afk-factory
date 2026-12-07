import { describe, expect, test } from "bun:test";

import type { Factory } from "@/client/features/factory/api/factory-api";
import {
  factoryStatusLine,
  type StatusLine,
} from "@/client/features/factory/lib/factory-status-line";
import { type AttentionEntry, attentionText } from "@/shared/attention-text";

// 時刻は、実行する場所の時間帯で組み立てる。書き出す文字も同じ時間帯のものなので、どの時間帯でも同じ結果になる。
const NOW = new Date(2026, 11, 4, 8, 30);
const LATER_TODAY = new Date(2026, 11, 4, 9, 5).toISOString();
const TOMORROW = new Date(2026, 11, 5, 9, 5).toISOString();
const IN_THREE_DAYS = new Date(2026, 11, 7, 8, 30).toISOString();
const TO_AGENT_SETTINGS = { kind: "agent_settings" } as const;

// 何も動いていない、ログイン済みのファクトリー。テストごとに、見たい項目だけを上書きする。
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

const LINE_CASES: readonly (readonly [string, Factory, StatusLine])[] = [
  [
    "not logged in",
    idleFactory({
      login: { loggedIn: false, expiresAt: null, command: "claude" },
    }),
    {
      text: "claude にログインしてください",
      link: TO_AGENT_SETTINGS,
      tone: "action",
    },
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
    {
      text: "claude のログインの期限が切れました",
      link: TO_AGENT_SETTINGS,
      tone: "action",
    },
  ],
  [
    "the usage threshold is reached and the window reset is known",
    autoRunning({
      idleReason: "usage_threshold",
      usage: usage({ fiveHourResetsAt: LATER_TODAY }),
    }),
    {
      text: "5時間の枠の残りを取っておくため、9:05 まで待ちます",
      link: null,
      tone: "waiting",
    },
  ],
  [
    "the usage threshold is reached and the window reset is unknown",
    autoRunning({ idleReason: "usage_threshold", usage: usage({}) }),
    {
      text: "5時間の枠の残りを取っておくため、待っています",
      link: null,
      tone: "waiting",
    },
  ],
  [
    "the usage threshold is reached and no usage is known",
    autoRunning({ idleReason: "usage_threshold" }),
    {
      text: "5時間の枠の残りを取っておくため、待っています",
      link: null,
      tone: "waiting",
    },
  ],
  [
    "gh is not logged in",
    autoRunning({ idleReason: "gh_not_logged_in" }),
    { text: "gh にログインしてください", link: null, tone: "action" },
  ],
  [
    "gitleaks cannot be started",
    autoRunning({ idleReason: "leak_scanner_missing" }),
    { text: "gitleaks を入れてください", link: null, tone: "action" },
  ],
  [
    "reviews are backed up",
    autoRunning({ idleReason: "review_backlog", inReviewCount: 3 }),
    {
      text: "確認待ちが 3 件あるため、待っています",
      link: null,
      tone: "action",
    },
  ],
  [
    "the login expires within 7 days",
    idleFactory({
      login: { loggedIn: true, expiresAt: IN_THREE_DAYS, command: "claude" },
    }),
    {
      text: "claude のログインの期限が 12月7日 に切れます",
      link: TO_AGENT_SETTINGS,
      tone: "notice",
    },
  ],
  [
    "gh timed out",
    autoRunning({ idleReason: "gh_timeout" }),
    {
      text: "GitHub に問い合わせられません（時間切れ）",
      link: null,
      tone: "waiting",
    },
  ],
  [
    "gh is missing",
    autoRunning({ idleReason: "gh_missing" }),
    { text: "gh が見つかりません", link: null, tone: "action" },
  ],
  [
    "GitHub cannot be reached",
    autoRunning({ idleReason: "gh_network" }),
    { text: "GitHub につながりません", link: null, tone: "waiting" },
  ],
  [
    "GitHub is rate limited",
    autoRunning({ idleReason: "gh_rate_limited" }),
    {
      text: "GitHub への問い合わせの回数が上限に達しました",
      link: null,
      tone: "waiting",
    },
  ],
  [
    "GitHub answer is unreadable",
    autoRunning({ idleReason: "gh_unexpected" }),
    { text: "GitHub の答えを読めませんでした", link: null, tone: "action" },
  ],
  [
    "gh token is rejected",
    autoRunning({ idleReason: "gh_token_rejected" }),
    {
      text: "GH_TOKEN または GITHUB_TOKEN のトークンを GitHub が受け付けませんでした",
      link: null,
      tone: "action",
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
    ).toEqual({ text, link: null, tone: "waiting" });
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

  // ログインの理由は、画面が読んだログインの状態と、着手の確かめが読んだ状態が食い違う間に、ログイン済みのまま届く。
  test.each([
    "not_logged_in",
    "login_expired",
    "auto_run_off",
    "busy",
    "nothing_to_start",
    null,
  ] as const)(
    "ignores the idle reason %s, which needs no words",
    (idleReason) => {
      const factory = autoRunning({ idleReason });

      expect(factoryStatusLine(factory, NOW)).toBeNull();
    },
  );

  test("says nothing about a running item", () => {
    expect(factoryStatusLine(idleFactory({ running: true }), NOW)).toBeNull();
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

  describe("when a config draft needs a person", () => {
    const AWAITING: AttentionEntry = {
      key: "draft:prep-1:1",
      kind: "draft_awaiting_approval",
      repository: "acme/web",
      productId: "product-a",
    };
    const FAILED: AttentionEntry = {
      key: "draft_failed:prep-2",
      kind: "draft_failed",
      repository: "acme/api",
      productId: "product-b",
    };
    const REPEATED_ENTRY: AttentionEntry = {
      key: "failures:r2",
      kind: "repeated_failure",
      failureKind: "checks_failed",
      workItemId: "item-2",
      title: "ログインを直す",
    };

    test("leads to the repository row of a draft that awaits approval", () => {
      const factory = idleFactory({ attention: [AWAITING] });

      expect(factoryStatusLine(factory, NOW)).toEqual({
        text: "acme/web の設定の案を確かめてください",
        link: {
          kind: "product_settings",
          productId: "product-a",
          repository: "acme/web",
        },
        tone: "action",
      });
    });

    test("leads to the repository row of a failed draft", () => {
      const factory = idleFactory({ attention: [FAILED] });

      expect(factoryStatusLine(factory, NOW)).toEqual({
        text: "acme/api の設定の案を作れませんでした",
        link: {
          kind: "product_settings",
          productId: "product-b",
          repository: "acme/api",
        },
        tone: "action",
      });
    });

    test("says the same as the notification title", () => {
      const line = factoryStatusLine(
        idleFactory({ attention: [AWAITING] }),
        NOW,
      );

      expect(line?.text).toBe(attentionText(AWAITING).title);
    });

    test("puts a draft that awaits approval before a failed draft", () => {
      const factory = idleFactory({ attention: [FAILED, AWAITING] });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "acme/web の設定の案を確かめてください",
      );
    });

    test("puts an idle reason before it", () => {
      const factory = autoRunning({
        idleReason: "gh_not_logged_in",
        attention: [AWAITING],
      });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "gh にログインしてください",
      );
    });

    test("puts the login problem before it", () => {
      const factory = idleFactory({
        attention: [AWAITING],
        login: { loggedIn: false, expiresAt: null, command: "claude" },
      });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "claude にログインしてください",
      );
    });

    test("puts a repeated failure before it", () => {
      const factory = idleFactory({ attention: [REPEATED_ENTRY, FAILED] });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "同じ理由の失敗が続いています",
      );
    });

    test("shows it once the repeated failure is gone", () => {
      const factory = idleFactory({ attention: [FAILED] });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "acme/api の設定の案を作れませんでした",
      );
    });

    test("puts it before the expiry warning", () => {
      const factory = idleFactory({
        attention: [AWAITING],
        login: { loggedIn: true, expiresAt: IN_THREE_DAYS, command: "claude" },
      });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "acme/web の設定の案を確かめてください",
      );
    });
  });

  describe("when the same failure repeats", () => {
    const ENTRY: AttentionEntry = {
      key: "failures:r2",
      kind: "repeated_failure",
      failureKind: "checks_failed",
      workItemId: "item-2",
      title: "ログインを直す",
    };
    const REPEATED: Factory["attention"] = [ENTRY];

    test("leads to the item of the newer failure", () => {
      const factory = idleFactory({ attention: REPEATED });

      expect(factoryStatusLine(factory, NOW)).toEqual({
        text: "同じ理由の失敗が続いています",
        link: { kind: "item_runs", workItemId: "item-2" },
        tone: "notice",
      });
    });

    test("says the same as the notification title", () => {
      const line = factoryStatusLine(idleFactory({ attention: REPEATED }), NOW);

      expect(line?.text).toBe(attentionText(ENTRY).title);
    });

    test("puts an idle reason before it", () => {
      const factory = autoRunning({
        idleReason: "gh_not_logged_in",
        attention: REPEATED,
      });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "gh にログインしてください",
      );
    });

    test("puts it before the expiry warning", () => {
      const factory = idleFactory({
        attention: REPEATED,
        login: { loggedIn: true, expiresAt: IN_THREE_DAYS, command: "claude" },
      });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "同じ理由の失敗が続いています",
      );
    });
  });

  test("shows nothing for attention that already has a place on screen", () => {
    const factory = idleFactory({
      attention: [
        {
          key: "idle:review_backlog",
          kind: "review_backlog",
          inReviewCount: 3,
        },
        {
          key: "paused:r1",
          kind: "decision_needed",
          reason: "ci_exposure",
          workItemId: "item-1",
          title: "ログインを直す",
          productId: "p",
        },
      ],
    });

    expect(factoryStatusLine(factory, NOW)).toBeNull();
  });

  describe("while the screen shows data from before a failed reload", () => {
    test("says so, quietly, without a link", () => {
      expect(factoryStatusLine(idleFactory(), NOW, true)).toEqual({
        text: "最新の内容を読めません。前に読めた内容を出しています。",
        link: null,
        tone: "notice",
      });
    });

    test("says so even when the factory itself could not be read", () => {
      expect(factoryStatusLine(null, NOW, true)?.text).toBe(
        "最新の内容を読めません。前に読めた内容を出しています。",
      );
    });

    test("comes before the login problem, whose state may be out of date", () => {
      const factory = idleFactory({
        login: { loggedIn: false, expiresAt: null, command: "claude" },
      });

      expect(factoryStatusLine(factory, NOW, true)?.text).toBe(
        "最新の内容を読めません。前に読めた内容を出しています。",
      );
    });
  });

  test("shows nothing when the factory could not be read", () => {
    expect(factoryStatusLine(null, NOW)).toBeNull();
  });
});
