import { describe, expect, test } from "bun:test";

import type { Factory } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import { factory, NOW, TIME_ZONE } from "@/cli/fakes.test-support";
import { createStyle } from "@/cli/lib/style";
import { idleText, loginSentence, renderStatus } from "@/cli/render/factory";
import { factoryStatusLine } from "@/client/features/factory/lib/factory-status-line";
import { loginSentence as clientLoginSentence } from "@/client/features/factory/lib/login";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

// 画面の関数は、この端末の時間帯で書く。突き合わせる側も、同じ時間帯にする。
const SYSTEM_ENV = { now: NOW, timeZone: undefined };

const LOGINS: readonly (readonly [string, Factory["login"]])[] = [
  ["logged out", { loggedIn: false, expiresAt: null, command: "x" }],
  [
    "logged in without an expiry",
    { loggedIn: true, expiresAt: null, command: "x" },
  ],
  [
    "expired",
    { loggedIn: true, expiresAt: "2026-12-06T00:00:00.000Z", command: "x" },
  ],
  [
    "expiring",
    { loggedIn: true, expiresAt: "2026-12-10T00:00:00.000Z", command: "x" },
  ],
  [
    "valid",
    { loggedIn: true, expiresAt: "2026-12-27T00:00:00.000Z", command: "x" },
  ],
];

describe("loginSentence", () => {
  test.each(LOGINS)(
    "says it as the settings screen does (%s)",
    (_case, login) => {
      expect(loginSentence(login, SYSTEM_ENV)).toBe(
        clientLoginSentence(login, NOW),
      );
    },
  );
});

const IDLE_CASES: readonly (readonly [string, Partial<Factory>])[] = [
  [
    "usage limited",
    {
      idleReason: "usage_limited",
      usageLimitEndsAt: "2026-12-07T06:00:00.000Z",
    },
  ],
  ["usage limited without an end", { idleReason: "usage_limited" }],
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
  ],
  [
    "above the usage threshold without a reset",
    { idleReason: "usage_threshold" },
  ],
  ["review backlog", { idleReason: "review_backlog", inReviewCount: 3 }],
  ["gh not logged in", { idleReason: "gh_not_logged_in" }],
  ["gitleaks missing", { idleReason: "leak_scanner_missing" }],
  ["gh missing", { idleReason: "gh_missing" }],
  ["gh unexpected", { idleReason: "gh_unexpected" }],
  ["gh timeout", { idleReason: "gh_timeout" }],
  ["gh network", { idleReason: "gh_network" }],
  ["gh rate limited", { idleReason: "gh_rate_limited" }],
  ["gh token rejected", { idleReason: "gh_token_rejected" }],
  ["busy", { idleReason: "busy" }],
  ["nothing to start", { idleReason: "nothing_to_start" }],
  ["not logged in", { idleReason: "not_logged_in" }],
  ["login expired", { idleReason: "login_expired" }],
  ["auto run off", { idleReason: "auto_run_off" }],
  ["no reason", { idleReason: null }],
];

function withAutoRun(overrides: Partial<Factory>): Factory {
  const base = factory(overrides);
  return { ...base, settings: { ...base.settings, autoRun: true } };
}

describe("idleText", () => {
  test.each(IDLE_CASES)(
    "gives the sentence of the status line of the screen (%s)",
    (_case, overrides) => {
      const state = withAutoRun(overrides);

      expect(idleText(state, SYSTEM_ENV) ?? null).toBe(
        factoryStatusLine(state, NOW)?.text ?? null,
      );
    },
  );

  test("says nothing while auto-run is off", () => {
    const state = factory({ idleReason: "gh_missing" });

    expect(idleText(state, SYSTEM_ENV)).toBeUndefined();
  });
});

describe("renderStatus", () => {
  test("lists the state of the factory", () => {
    const state = withAutoRun({
      running: true,
      inReviewCount: 2,
      pausedCount: 1,
    });

    expect(renderStatus(state, PLAIN)).toEqual([
      "自動進行      入",
      "ログイン      ログインしています（期限: 12月27日）",
      "ファクトリー  動いています",
      "確認待ち      2 件",
      "一時停止      1 件",
    ]);
  });

  test("says why the factory does not start while it waits", () => {
    const state = withAutoRun({
      idleReason: "usage_limited",
      usageLimitEndsAt: "2026-12-07T06:00:00.000Z",
    });

    expect(renderStatus(state, PLAIN).at(-1)).toBe(
      "着手しない理由  利用の上限に達しました。15:00 に再開します。",
    );
  });

  test("lists what needs the user, as the browser notification says it", () => {
    const state = withAutoRun({
      idleReason: "gh_not_logged_in",
      attention: [
        {
          key: "idle:gh_not_logged_in",
          kind: "start_blocked",
          reason: "gh_not_logged_in",
        },
        {
          key: "paused:run-1",
          kind: "decision_needed",
          reason: "ci_files_changed",
          workItemId: "w1",
          title: "ログインを直す",
          productId: null,
        },
      ],
    });

    expect(renderStatus(state, PLAIN).slice(-6)).toEqual([
      "",
      "人の出番",
      "  gh にログインしてください",
      "    自動進行が止まっています",
      "  ワークフローの変更を確かめてください",
      "    ログインを直す",
    ]);
  });

  test("does not repeat the idle reason that is among what needs the user", () => {
    const state = withAutoRun({
      idleReason: "gh_not_logged_in",
      attention: [
        {
          key: "idle:gh_not_logged_in",
          kind: "start_blocked",
          reason: "gh_not_logged_in",
        },
      ],
    });

    expect(
      renderStatus(state, PLAIN).some((line) =>
        line.includes("着手しない理由"),
      ),
    ).toBe(false);
  });

  test("removes control characters from the titles", () => {
    const state = factory({
      attention: [
        {
          key: "paused:run-1",
          kind: "decision_needed",
          reason: "ci_exposure",
          workItemId: "w1",
          title: "a\u001b[2Jb",
          productId: null,
        },
      ],
    });

    expect(renderStatus(state, PLAIN).at(-1)).toBe("    a[2Jb");
  });

  test("dims the labels when color is on", () => {
    const state = factory();

    const [first] = renderStatus(state, { ...PLAIN, style: createStyle(true) });

    expect(first).toContain("\u001b[2m自動進行\u001b[22m");
  });
});
