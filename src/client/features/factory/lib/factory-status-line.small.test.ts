import { describe, expect, test } from "bun:test";

import type { Factory } from "@/client/features/factory/api/factory-api";
import {
  factoryStatusLine,
  loginRowToFocus,
  type StatusLine,
  withoutInternalErrorSurge,
} from "@/client/features/factory/lib/factory-status-line";
import { type AttentionEntry, attentionText } from "@/shared/attention-text";
import { COUNT_LIMIT_DEFAULTS } from "@/shared/count-limits.test-support";
import { LIMIT_DEFAULTS } from "@/shared/stage-limits.test-support";

// 時刻は、実行する場所の時間帯で組み立てる。書き出す文字も同じ時間帯のものなので、どの時間帯でも同じ結果になる。
const NOW = new Date(2026, 11, 4, 8, 30);
const LATER_TODAY = new Date(2026, 11, 4, 9, 5).toISOString();
const TOMORROW = new Date(2026, 11, 5, 9, 5).toISOString();
const IN_THREE_DAYS = new Date(2026, 11, 7, 8, 30).toISOString();
const TO_WORK_SETTINGS = { kind: "work_settings" } as const;

// 何も動いていない、ログイン済みのファクトリー。テストごとに、見たい項目だけを上書きする。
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
    limitType: null,
    windows: [],
    ...overrides,
  };
}

const LINE_CASES: readonly (readonly [string, Factory, StatusLine])[] = [
  [
    "codex is chosen but not logged in",
    idleFactory({
      codexLogin: { state: "logged_out", command: "codex login" },
    }),
    {
      text: "codex のログインを確認してください",
      link: TO_WORK_SETTINGS,
      tone: "action",
    },
  ],
  [
    "not logged in",
    idleFactory({
      login: { loggedIn: false, expiresAt: null, command: "claude" },
    }),
    {
      text: "claude にログインしてください",
      link: TO_WORK_SETTINGS,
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
      link: TO_WORK_SETTINGS,
      tone: "action",
    },
  ],
  [
    "the usage threshold is reached and a window blocks",
    autoRunning({
      idleReason: "usage_threshold",
      usageBlockingWindow: {
        key: "five_hour",
        utilization: 0.9,
        resetsAt: LATER_TODAY,
      },
    }),
    {
      text: "5時間の枠の残りを取っておくため、9:05 まで待ちます",
      link: null,
      tone: "waiting",
    },
  ],
  [
    "the usage threshold is reached and no window blocks",
    autoRunning({ idleReason: "usage_threshold", usage: usage({}) }),
    {
      text: "利用の枠の残りを取っておくため、待っています",
      link: null,
      tone: "waiting",
    },
  ],
  [
    "the usage threshold is reached and no usage is known",
    autoRunning({ idleReason: "usage_threshold" }),
    {
      text: "利用の枠の残りを取っておくため、待っています",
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
    "betterleaks cannot be started",
    autoRunning({ idleReason: "leak_scanner_missing" }),
    { text: "betterleaks を入れてください", link: null, tone: "action" },
  ],
  [
    "reviews are backed up",
    autoRunning({ idleReason: "review_backlog", inReviewCount: 3 }),
    {
      text: "PR の確認待ちが3件あるため待っています",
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
      link: TO_WORK_SETTINGS,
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
    { text: "GitHub に接続できません", link: null, tone: "waiting" },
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
    { text: "GitHub の応答を読み取れませんでした", link: null, tone: "action" },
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

  test("says that new work waits for an automatic update", () => {
    expect(
      factoryStatusLine(
        autoRunning({
          running: true,
          idleReason: "update_pending",
          update: {
            kind: "available",
            tag: "v0.69.0",
            blocker: null,
            automatic: true,
          },
        }),
        NOW,
      ),
    ).toEqual({
      text: "新しいバージョン（v0.69.0）に更新するため、動いている作業が終わるまで着手を控えています",
      link: null,
      tone: "waiting",
    });
  });

  test("says that asked work waits for an automatic update while auto-run is off", () => {
    expect(
      factoryStatusLine(
        idleFactory({ running: true, idleReason: "update_pending" }),
        NOW,
      ),
    ).toEqual({
      text: "新しいバージョンに更新するため、動いている作業が終わるまで着手を控えています",
      link: null,
      tone: "waiting",
    });
  });

  test("shows nothing while the slots are only full", () => {
    expect(
      factoryStatusLine(
        autoRunning({ running: true, idleReason: "busy" }),
        NOW,
      ),
    ).toBeNull();
  });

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
    "held",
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

  describe("when the same failure repeats", () => {
    const ENTRY: AttentionEntry = {
      key: "failures:r2",
      kind: "repeated_failure",
      failureKind: "checks_failed",
      stopped: false,
      workItemId: "item-2",
      workItemNumber: 1,
      title: "ログインを直す",
    };
    const REPEATED: Factory["attention"] = [ENTRY];

    test("leads to the item of the newer failure", () => {
      const factory = idleFactory({ attention: REPEATED });

      expect(factoryStatusLine(factory, NOW)).toEqual({
        text: "直近2回の実行が同じ理由で失敗しました",
        link: {
          kind: "item_runs",
          workItemId: "item-2",
          label: "失敗を開く",
        },
        tone: "notice",
      });
    });

    test("calls the runs a stop when both of them stopped for input", () => {
      const factory = idleFactory({
        attention: [{ ...ENTRY, stopped: true }],
      });

      expect(factoryStatusLine(factory, NOW)).toEqual({
        text: "直近2回の実行が同じ理由で中断しました",
        link: {
          kind: "item_runs",
          workItemId: "item-2",
          label: "中断した実行を開く",
        },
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
        "直近2回の実行が同じ理由で失敗しました",
      );
    });
  });

  describe("when internal errors surge", () => {
    const SURGE: AttentionEntry = {
      key: "internal_error_surge:1",
      kind: "internal_error_surge",
      startedAt: LATER_TODAY,
    };
    const LINE: StatusLine = {
      text: "内部エラーが急に増えています",
      link: { kind: "stats_failures" },
      tone: "notice",
    };

    test("gives way to what stops the factory on the away screen", () => {
      const surging = autoRunning({
        idleReason: "review_backlog",
        attention: [SURGE],
      });

      expect([
        factoryStatusLine(withoutInternalErrorSurge(surging), NOW),
        factoryStatusLine(
          withoutInternalErrorSurge(idleFactory({ attention: [SURGE] })),
          NOW,
        ),
        withoutInternalErrorSurge(null),
      ]).toEqual([
        factoryStatusLine(autoRunning({ idleReason: "review_backlog" }), NOW),
        null,
        null,
      ]);
    });

    test("leads to the failures of the stats, even while auto run is off", () => {
      expect(
        factoryStatusLine(idleFactory({ attention: [SURGE] }), NOW),
      ).toEqual(LINE);
    });

    test.each([
      "gh_not_logged_in",
      "leak_scanner_missing",
      "gh_missing",
      "gh_unexpected",
      "gh_token_rejected",
    ] as const)(
      "comes after %s, which a person has to repair",
      (idleReason) => {
        const factory = autoRunning({ idleReason });

        expect(
          factoryStatusLine({ ...factory, attention: [SURGE] }, NOW),
        ).toEqual(factoryStatusLine(factory, NOW));
      },
    );

    test.each([
      "review_backlog",
      "usage_limited",
      "usage_threshold",
      "update_pending",
      "gh_timeout",
      "gh_network",
      "gh_rate_limited",
      "busy",
      null,
    ] as const)("comes before the idle reason %s", (idleReason) => {
      expect(
        factoryStatusLine(autoRunning({ idleReason, attention: [SURGE] }), NOW),
      ).toEqual(LINE);
    });

    test("comes after a missing login of codex", () => {
      const factory = idleFactory({
        codexLogin: { state: "logged_out", command: "codex login" },
        attention: [SURGE],
      });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "codex のログインを確認してください",
      );
    });

    test("comes after the hold of new work", () => {
      const factory = idleFactory({
        hold: { until: LATER_TODAY },
        attention: [SURGE],
      });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "更新の準備のため、新しい作業の開始を止めています",
      );
    });

    test("comes before a repeated failure", () => {
      const factory = idleFactory({
        attention: [
          {
            key: "failures:r2",
            kind: "repeated_failure",
            failureKind: "checks_failed",
            stopped: false,
            workItemId: "item-2",
            workItemNumber: 1,
            title: "ログインを直す",
          },
          SURGE,
        ],
      });

      expect(factoryStatusLine(factory, NOW)).toEqual(LINE);
    });
  });

  test("shows nothing for attention that already has a place on screen", () => {
    const factory = idleFactory({
      attention: [
        {
          key: "idle:review_backlog",
          kind: "review_backlog",
          inReviewCount: 3,
          awaitingInputCount: 0,
          gateReviewCount: 0,
        },
        {
          key: "paused:r1",
          kind: "decision_needed",
          reason: "ci_files_changed",
          workItemId: "item-1",
          workItemNumber: 1,
          title: "ログインを直す",
        },
      ],
    });

    expect(factoryStatusLine(factory, NOW)).toBeNull();
  });

  test("shows nothing for a pull request that conflicts, which the detail of the item shows", () => {
    const factory = idleFactory({
      attention: [
        {
          key: "pull_request_conflicting:run-1",
          kind: "pull_request_conflicting",
          workItemId: "item-1",
          workItemNumber: 1,
          title: "ログインを直す",
        },
      ],
    });

    expect(factoryStatusLine(factory, NOW)).toBeNull();
  });

  test("shows nothing for a change of the Issue, which the row and the detail of the item show", () => {
    const factory = idleFactory({
      attention: [
        {
          key: "issue_changed:item-1",
          kind: "issue_changed",
          workItemId: "item-1",
          workItemNumber: 1,
          title: "ログインを直す",
          bodyEdited: true,
          newComments: 1,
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

  describe("while the factory holds new work for an update", () => {
    const HOLD = { until: new Date(2026, 11, 4, 8, 35).toISOString() };
    const HELD_TEXT = "更新の準備のため、新しい作業の開始を止めています";
    const REPEATED: Factory["attention"] = [
      {
        key: "failures:r2",
        kind: "repeated_failure",
        failureKind: "checks_failed",
        stopped: false,
        workItemId: "item-2",
        workItemNumber: 1,
        title: "ログインを直す",
      },
    ];

    test("says so quietly, without a link or a countdown", () => {
      expect(factoryStatusLine(idleFactory({ hold: HOLD }), NOW)).toEqual({
        text: HELD_TEXT,
        link: null,
        tone: "waiting",
      });
    });

    test("says so while auto run is off, because work that a person asked for is held too", () => {
      const factory = idleFactory({ hold: HOLD });

      expect(factory.settings.autoRun).toBe(false);
      expect(factoryStatusLine(factory, NOW)?.text).toBe(HELD_TEXT);
    });

    test("comes after the notice of data from before a failed reload", () => {
      expect(
        factoryStatusLine(idleFactory({ hold: HOLD }), NOW, true)?.text,
      ).toBe("最新の内容を読めません。前に読めた内容を出しています。");
    });

    test("comes after a login that is not there", () => {
      const factory = idleFactory({
        hold: HOLD,
        login: { loggedIn: false, expiresAt: null, command: "claude" },
      });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "claude にログインしてください",
      );
    });

    test("comes after a login that has expired", () => {
      const factory = idleFactory({
        hold: HOLD,
        login: {
          loggedIn: true,
          expiresAt: new Date(2026, 11, 4, 8, 0).toISOString(),
          command: "claude",
        },
      });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "claude のログインの期限が切れました",
      );
    });

    test.each([
      ["a reason that waits", { idleReason: "usage_limited" }],
      ["a reason that needs a person", { idleReason: "gh_not_logged_in" }],
      ["a full review backlog", { idleReason: "review_backlog" }],
    ] as const)("comes before %s", (_case, overrides) => {
      const factory = autoRunning({ ...overrides, hold: HOLD });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(HELD_TEXT);
    });

    test("comes before a failure that repeats", () => {
      const factory = idleFactory({ hold: HOLD, attention: REPEATED });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(HELD_TEXT);
    });

    test("comes before the warning that the login expires soon", () => {
      const factory = idleFactory({
        hold: HOLD,
        login: { loggedIn: true, expiresAt: IN_THREE_DAYS, command: "claude" },
      });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(HELD_TEXT);
    });

    test("lets the next line show once the hold is gone", () => {
      const factory = autoRunning({
        idleReason: "gh_not_logged_in",
        hold: null,
      });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "gh にログインしてください",
      );
    });
  });

  describe("while the update of the server is on the way", () => {
    const HOLD = { until: new Date(2026, 11, 4, 8, 35).toISOString() };
    const HELD_TEXT = "更新の準備のため、新しい作業の開始を止めています";
    const UPDATING = {
      kind: "updating",
      tag: "v0.22.0",
    } as const satisfies Factory["update"];

    test("links a reserved update to the general settings, where it can be cancelled", () => {
      const factory = idleFactory({
        hold: HOLD,
        update: { kind: "waiting", tag: "v0.22.0" },
      });

      expect(factoryStatusLine(factory, NOW)).toEqual({
        text: HELD_TEXT,
        link: { kind: "general_settings" },
        tone: "waiting",
      });
    });

    test("does not link a hold of the terminal, which cannot be cancelled here", () => {
      const factory = idleFactory({
        hold: HOLD,
        update: { kind: "available", tag: "v0.22.0", blocker: null },
      });

      expect(factoryStatusLine(factory, NOW)?.link).toBeNull();
    });

    test("says that the update is in progress, quietly", () => {
      const factory = idleFactory({ hold: HOLD, update: UPDATING });

      expect(factoryStatusLine(factory, NOW)).toEqual({
        text: "v0.22.0 に更新しています。その間、サーバーは止まります。",
        link: null,
        tone: "waiting",
      });
    });

    test("says that the update is in progress, though the hold has not been read", () => {
      expect(
        factoryStatusLine(idleFactory({ update: UPDATING }), NOW)?.text,
      ).toBe("v0.22.0 に更新しています。その間、サーバーは止まります。");
    });

    test("comes after a login that is not there", () => {
      const factory = idleFactory({
        update: UPDATING,
        login: { loggedIn: false, expiresAt: null, command: "claude" },
      });

      expect(factoryStatusLine(factory, NOW)?.text).toBe(
        "claude にログインしてください",
      );
    });

    test("replaces the notice of data from before a failed reload while the server restarts", () => {
      const factory = idleFactory({ update: UPDATING });

      expect(factoryStatusLine(factory, NOW, true, "restarting")).toEqual({
        text: "v0.22.0 に更新しています。その間、サーバーは止まります。",
        link: null,
        tone: "waiting",
      });
    });

    test("says that the update is in progress for a reservation seen last", () => {
      const factory = idleFactory({
        hold: HOLD,
        update: { kind: "waiting", tag: "v0.22.0" },
      });

      expect(factoryStatusLine(factory, NOW, true, "restarting")?.text).toBe(
        "v0.22.0 に更新しています。その間、サーバーは止まります。",
      );
    });

    test("says that the server does not answer, and asks for a person, after the limit", () => {
      const factory = idleFactory({ update: UPDATING });

      expect(factoryStatusLine(factory, NOW, true, "lost")).toEqual({
        text: "サーバーが応答しません。ターミナルで afktory service status を実行してください。",
        link: null,
        tone: "action",
      });
    });

    test("shows nothing of an update when the factory was not read, even for a restart", () => {
      expect(factoryStatusLine(null, NOW, false, "restarting")).toBeNull();
    });

    test("keeps the notice of data from before a failed reload when it is not an update", () => {
      expect(factoryStatusLine(idleFactory(), NOW, true, "none")?.text).toBe(
        "最新の内容を読めません。前に読めた内容を出しています。",
      );
    });
  });
});

describe("loginRowToFocus", () => {
  const CODEX_OUT = { state: "logged_out", command: "codex login" } as const;
  const OUT = { loggedIn: false, expiresAt: null, command: "claude" };
  const EXPIRING = {
    loggedIn: true,
    expiresAt: IN_THREE_DAYS,
    command: "claude",
  };

  test.each([
    ["nothing is wrong", {}, null],
    ["claude is logged out", { login: OUT }, "claude"],
    ["claude expires soon", { login: EXPIRING }, "claude"],
    ["codex is logged out", { codexLogin: CODEX_OUT }, "codex"],
    ["both are logged out", { login: OUT, codexLogin: CODEX_OUT }, "claude"],
    [
      "codex is logged out and claude only expires soon",
      { login: EXPIRING, codexLogin: CODEX_OUT },
      "codex",
    ],
  ] as const)(
    "picks the row that the line means when %s",
    (_case, overrides, row) => {
      expect(loginRowToFocus(idleFactory(overrides), NOW)).toBe(row);
    },
  );
});
