import { describe, expect, test } from "bun:test";

import type { ScheduledCheckRow } from "@/client/features/products/api/products-api";
import { recheckFailureMessage } from "@/client/features/products/lib/repository-blocker-text";
import {
  canRetryScheduledCheckSave,
  COMMAND_CHANGED_TITLE,
  saveScheduledCheckFailureMessage,
  scheduledCheckDraftOf,
  scheduledCheckKey,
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
