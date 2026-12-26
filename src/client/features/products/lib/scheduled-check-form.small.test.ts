import { describe, expect, test } from "bun:test";

import type { ScheduledCheckRow } from "@/client/features/products/api/products-api";
import { recheckFailureMessage } from "@/client/features/products/lib/repository-blocker-text";
import {
  canRetryScheduledCheckSave,
  canRunScheduledCheck,
  COMMAND_CHANGED_TITLE,
  runScheduledCheckFailureMessage,
  saveScheduledCheckFailureMessage,
  scheduledCheckAttentionText,
  scheduledCheckDescription,
  scheduledCheckDraftOf,
  scheduledCheckKey,
  scheduledCheckNoteText,
  scheduledCheckProgressTexts,
  scheduledCheckResultTexts,
  scheduledCheckStateText,
  scheduledCheckSubject,
  scheduledCheckSwitchText,
  scheduleOfDraft,
} from "@/client/features/products/lib/scheduled-check-form";
import { connectionFailureMessage } from "@/client/lib/form-errors";

const SETTING: NonNullable<ScheduledCheckRow["setting"]> = {
  id: "c1",
  enabled: true,
  approvedCommand: "bun audit",
  schedule: { cadence: "monthly", monthDay: 31, minuteOfDay: 545 },
  passGhLogin: true,
};

describe("scheduledCheckDraftOf", () => {
  test("starts switched off and without the login of gh", () => {
    expect(scheduledCheckDraftOf(null)).toEqual({
      enabled: false,
      cadence: "weekly",
      weekday: 1,
      monthDay: 1,
      time: "09:00",
      passGhLogin: false,
    });
  });

  test("starts from what the user decided", () => {
    expect(scheduledCheckDraftOf(SETTING)).toEqual({
      enabled: true,
      cadence: "monthly",
      weekday: 1,
      monthDay: 31,
      time: "09:05",
      passGhLogin: true,
    });
  });
});

describe("scheduleOfDraft", () => {
  test.each([
    { cadence: "daily", minuteOfDay: 0 },
    { cadence: "weekly", weekday: 0, minuteOfDay: 1439 },
    { cadence: "monthly", monthDay: 31, minuteOfDay: 545 },
  ] as const)("gives back the schedule of a setting (%p)", (schedule) => {
    expect(
      scheduleOfDraft(scheduledCheckDraftOf({ ...SETTING, schedule })),
    ).toEqual(schedule);
  });

  test("has no schedule while the time is empty", () => {
    expect(
      scheduleOfDraft({ ...scheduledCheckDraftOf(null), time: "" }),
    ).toBeUndefined();
  });
});

describe("saveScheduledCheckFailureMessage", () => {
  test("uses the common text for a lost connection", () => {
    expect(
      saveScheduledCheckFailureMessage({ ok: false, reason: "network" }),
    ).toBe(connectionFailureMessage("network"));
  });

  test("tells why GitHub could not be asked", () => {
    const failure = {
      ok: false,
      reason: "gh",
      code: "gh_unauthenticated",
    } as const;

    expect(saveScheduledCheckFailureMessage(failure)).toBe(
      recheckFailureMessage(failure),
    );
  });

  test("asks to look at the command that changed", () => {
    expect(
      saveScheduledCheckFailureMessage({
        ok: false,
        reason: "command_changed",
      }),
    ).toContain("今のコマンドを確かめてから");
  });
});

describe("canRetryScheduledCheckSave", () => {
  test.each([
    ["network", true],
    ["server", true],
    ["gh", true],
    ["command_changed", false],
    ["scheduled_elsewhere", false],
    ["not_found", false],
  ] as const)("answers for %s with %p", (reason, expected) => {
    expect(canRetryScheduledCheckSave(reason)).toBe(expected);
  });
});

describe("scheduledCheckStateText", () => {
  test.each([
    [
      { state: "ready", setting: SETTING },
      "入（毎月31日 9:05）、gh のログインを渡します",
    ],
    [
      {
        state: "ready",
        setting: { ...SETTING, enabled: false, passGhLogin: false },
      },
      "切（毎月31日 9:05）",
    ],
    [{ state: "ready", setting: null }, "まだ設定していません"],
    [{ state: "unset", setting: null }, "まだ設定していません"],
    [
      { state: "not_in_config", setting: SETTING },
      "設定のファイルにありません",
    ],
    [
      { state: "config_unreadable", setting: null },
      "設定のファイルがないか、読めません",
    ],
    [{ state: "command_changed", setting: SETTING }, COMMAND_CHANGED_TITLE],
  ] as const)("writes %p", (row, expected) => {
    expect(scheduledCheckStateText(row)).toBe(expected);
  });
});

describe("how a check went", () => {
  // 時刻の文は、この Mac の時間帯で書く。
  const NOW = new Date(2026, 11, 7, 12, 0);
  const LATER = new Date(2026, 11, 7, 18, 0).toISOString();
  const EARLIER = new Date(2026, 11, 6, 9, 5).toISOString();
  const IDLE = {
    nextDueAt: LATER,
    activity: null,
    last: null,
    block: null,
  } as const;
  const READY = { state: "ready", setting: SETTING, progress: IDLE } as const;

  test.each([
    ["passed", null, "前：12月6日 9:05、問題なし"],
    ["item_added", null, "前：12月6日 9:05、作業項目を足した"],
    ["previous_open", null, "前：12月6日 9:05、前の項目が終わっていない"],
    ["same_as_declined", null, "前：12月6日 9:05、前に見送った問題と同じ"],
    ["problem", null, "前：12月6日 9:05、問題あり"],
    ["unverified", null, "前：12月6日 9:05、確かめられなかった"],
    [
      "cannot_run",
      "timed_out",
      "前：12月6日 9:05、動かせない（setup かコマンドが、時間の上限を超えた）",
    ],
    [
      "cannot_run",
      "not_started",
      "前：12月6日 9:05、動かせない（コマンドを起動できなかった）",
    ],
    ["interrupted", null, "前：12月6日 9:05、途切れた"],
    // 前の版が残した結果。
    ["failed", null, "前：12月6日 9:05、失敗"],
  ] as const)("tells the last result (%s, %p)", (outcome, reason, expected) => {
    const last = { finishedAt: EARLIER, outcome, reason };

    expect(
      scheduledCheckProgressTexts(
        { ...READY, progress: { ...IDLE, last } },
        NOW,
      ).last,
    ).toBe(expected);
  });

  test("lists the recent results, with the item that a round added", () => {
    const base = { finishedAt: EARLIER, reason: null, workItem: null };

    expect(
      scheduledCheckResultTexts(
        [
          {
            ...base,
            id: 3,
            outcome: "item_added",
            workItem: { id: "w1", number: 128 },
          },
          // 項目は、もう消えている。
          { ...base, id: 2, outcome: "item_added" },
          { ...base, id: 1, outcome: "cannot_run", reason: "setup_failed" },
        ],
        NOW,
      ),
    ).toEqual([
      {
        id: 3,
        at: "12月6日 9:05",
        text: "作業項目を足した",
        workItem: { id: "w1", text: "AFK-128" },
      },
      { id: 2, at: "12月6日 9:05", text: "作業項目を足した", workItem: null },
      {
        id: 1,
        at: "12月6日 9:05",
        text: "動かせない（setup が失敗した）",
        workItem: null,
      },
    ]);
  });

  test.each([
    ["the next time", READY, "次：18:00"],
    [
      "a time that came",
      { ...READY, progress: { ...IDLE, nextDueAt: EARLIER } },
      "まもなく流します",
    ],
    [
      "a request",
      { ...READY, progress: { ...IDLE, activity: "requested" } },
      "まもなく流します",
    ],
    [
      "a round under way",
      {
        ...READY,
        state: "command_changed",
        progress: { ...IDLE, activity: "running" },
      },
      "流しています",
    ],
    ["no time", { ...READY, progress: { ...IDLE, nextDueAt: null } }, null],
    ["a changed command", { ...READY, state: "command_changed" }, null],
    ["a lost registration", { ...READY, state: "not_in_config" }, null],
    ["a wrong file", { ...READY, state: "config_invalid" }, null],
    [
      "a check that is off",
      { ...READY, setting: { ...SETTING, enabled: false } },
      null,
    ],
    ["no setting", { state: "unset", setting: null, progress: null }, null],
  ] as const)("tells what comes next (%s)", (_case, row, expected) => {
    expect(scheduledCheckProgressTexts(row, NOW)).toEqual({
      last: null,
      next: expected,
    });
  });

  test("can be run at once only while it is on, ready and idle", () => {
    expect([
      canRunScheduledCheck(READY),
      canRunScheduledCheck({ ...READY, state: "config_unread" }),
      canRunScheduledCheck({
        ...READY,
        setting: { ...SETTING, enabled: false },
      }),
      canRunScheduledCheck({
        ...READY,
        progress: { ...IDLE, activity: "running" },
      }),
    ]).toEqual([true, false, false, false]);
  });

  test("tells why it could not be run", () => {
    expect(runScheduledCheckFailureMessage("network")).toBe(
      connectionFailureMessage("network"),
    );
    expect(runScheduledCheckFailureMessage("not_scheduled")).toBe(
      "この確認は切になっています。入にすると流せます。",
    );
    expect(runScheduledCheckFailureMessage("previous_item_open")).toBe(
      "前に足した作業項目が終わっていないので、流せません。完了か中止にすると流せます。",
    );
  });
});

describe("what needs the user", () => {
  const PROGRESS = {
    nextDueAt: null,
    activity: null,
    last: null,
    block: null,
  } as const;
  const READY = {
    state: "ready",
    setting: SETTING,
    progress: PROGRESS,
  } as const;
  const OFF = { ...SETTING, enabled: false };
  const CANNOT_RUN = { ...PROGRESS, block: "cannot_run" } as const;

  test.each([
    ["nothing", READY, null],
    [
      "a changed command",
      { ...READY, state: "command_changed" },
      COMMAND_CHANGED_TITLE,
    ],
    [
      "a wrong file, before how the last round went",
      { ...READY, state: "config_invalid", progress: CANNOT_RUN },
      "設定のファイルの形が正しくないので流れません",
    ],
    [
      "a file that cannot be read",
      { ...READY, state: "config_unreadable" },
      "設定のファイルがないか、読めません",
    ],
    [
      "a check that could not be run",
      { ...READY, progress: CANNOT_RUN },
      "確認を動かせませんでした",
    ],
    [
      "a check that stays unverified, even after a later result",
      {
        ...READY,
        progress: {
          ...PROGRESS,
          block: "unverified",
          last: {
            finishedAt: "2026-12-06T00:05:00.000Z",
            outcome: "interrupted",
            reason: null,
          },
        },
      },
      "つながらないなどで、確かめられていません",
    ],
    [
      "a command that came back, until the notice ends",
      { ...READY, progress: { ...PROGRESS, block: "command_changed" } },
      "設定のファイルは直っています。まもなく知らせが消えます",
    ],
    [
      "a file that was put right, until the notice ends",
      { ...READY, progress: { ...PROGRESS, block: "config_invalid" } },
      "設定のファイルは直っています。まもなく知らせが消えます",
    ],
    [
      "a changed command whose file is not read yet",
      {
        ...READY,
        state: "config_unread",
        progress: { ...PROGRESS, block: "command_changed" },
      },
      COMMAND_CHANGED_TITLE,
    ],
    [
      "a check that is off",
      { state: "command_changed", setting: OFF, progress: CANNOT_RUN },
      null,
    ],
    [
      "a check that left the file",
      { ...READY, state: "not_in_config", progress: CANNOT_RUN },
      null,
    ],
    [
      "a check without a setting",
      { state: "unset", setting: null, progress: null },
      null,
    ],
  ] as const)("is told for %s", (_case, row, expected) => {
    expect(scheduledCheckAttentionText(row)).toBe(expected);
  });

  test("is written on the closed row, or else why the check cannot be used", () => {
    expect([
      scheduledCheckNoteText({ ...READY, progress: CANNOT_RUN }),
      scheduledCheckNoteText({
        ...READY,
        state: "config_unread",
        progress: CANNOT_RUN,
      }),
      scheduledCheckNoteText({ ...READY, state: "config_unread" }),
      scheduledCheckNoteText({ ...READY, state: "not_in_config" }),
      scheduledCheckNoteText(READY),
      scheduledCheckNoteText({
        state: "unset",
        setting: null,
        progress: null,
      }),
    ]).toEqual([
      "確認を動かせませんでした",
      "確認を動かせませんでした。設定のファイルをまだ読んでいません",
      "設定のファイルをまだ読んでいません",
      "設定のファイルにありません",
      null,
      null,
    ]);
  });

  test("is read out with the state, without saying the same twice", () => {
    expect(scheduledCheckDescription({ ...READY, progress: CANNOT_RUN })).toBe(
      "確認を動かせませんでした。入（毎月31日 9:05）、gh のログインを渡します",
    );
    expect(
      scheduledCheckDescription({ ...READY, state: "command_changed" }),
    ).toBe(COMMAND_CHANGED_TITLE);
  });

  test("tells in a word whether the check is on", () => {
    expect([SETTING, OFF, null].map(scheduledCheckSwitchText)).toEqual([
      "入",
      "切",
      "未設定",
    ]);
  });
});

describe("the names of a row", () => {
  const repository = { id: "r1", fullName: "acme/web" };
  const product = { id: "p1", name: "会計" };

  test("hold the check, the product and the repository", () => {
    const row = { product, repository, name: "audit" };

    expect(scheduledCheckSubject(row)).toBe("audit（会計、acme/web）");
    expect(scheduledCheckKey(row)).toBe("r1 audit");
  });

  test("hold the repository and the product for a file that cannot be read", () => {
    const row = { product, repository, name: null };

    expect(scheduledCheckSubject(row)).toBe("acme/web（会計）");
    expect(scheduledCheckKey(row)).toBe("r1 ");
  });
});
