import { describe, expect, test } from "bun:test";

import type { ScheduledCheckRow } from "@/client/features/products/api/products-api";
import { recheckFailureMessage } from "@/client/features/products/lib/repository-blocker-text";
import {
  canRetryScheduledCheckSave,
  canRunScheduledCheck,
  COMMAND_CHANGED_TITLE,
  runScheduledCheckFailureMessage,
  saveScheduledCheckFailureMessage,
  scheduledCheckDraftOf,
  scheduledCheckKey,
  scheduledCheckProgressTexts,
  scheduledCheckStateText,
  scheduledCheckSubject,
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
  const IDLE = { nextDueAt: LATER, activity: null, last: null } as const;
  const READY = { state: "ready", setting: SETTING, progress: IDLE } as const;

  test.each([
    ["passed", null, "12月6日 9:05、問題なし"],
    ["item_added", null, "12月6日 9:05、作業項目を足した"],
    ["previous_open", null, "12月6日 9:05、前の項目が終わっていない"],
    ["same_as_declined", null, "12月6日 9:05、前に見送った問題と同じ"],
    ["problem", null, "12月6日 9:05、問題あり"],
    ["unverified", null, "12月6日 9:05、確かめられなかった"],
    [
      "cannot_run",
      "timed_out",
      "12月6日 9:05、動かせない（setup かコマンドが、時間の上限を超えた）",
    ],
    [
      "cannot_run",
      "not_started",
      "12月6日 9:05、動かせない（コマンドを起動できなかった）",
    ],
    ["interrupted", null, "12月6日 9:05、途切れた"],
    // 前の版が残した結果。
    ["failed", null, "12月6日 9:05、失敗"],
  ] as const)("tells the last result (%s, %p)", (outcome, reason, expected) => {
    const last = { finishedAt: EARLIER, outcome, reason };

    expect(
      scheduledCheckProgressTexts(
        { ...READY, progress: { ...IDLE, last } },
        NOW,
      ).last,
    ).toBe(expected);
  });

  test.each([
    ["the next time", READY, "18:00"],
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

describe("the names of a row", () => {
  const repository = { id: "r1", fullName: "acme/web" };

  test("hold the check and the repository", () => {
    const row = { repository, name: "audit" };

    expect(scheduledCheckSubject(row)).toBe("audit（acme/web）");
    expect(scheduledCheckKey(row)).toBe("r1 audit");
  });

  test("hold only the repository for a file that cannot be read", () => {
    const row = { repository, name: null };

    expect(scheduledCheckSubject(row)).toBe("acme/web");
    expect(scheduledCheckKey(row)).toBe("r1 ");
  });
});
