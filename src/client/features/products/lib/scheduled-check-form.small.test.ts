import { describe, expect, test } from "bun:test";

import type { ScheduledCheckRow } from "@/client/features/products/api/products-api";
import { recheckFailureMessage } from "@/client/features/products/lib/repository-blocker-text";
import {
  canRetryScheduledCheckSave,
  isScheduledCheckDraftChanged,
  runScheduledCheckFailureMessage,
  saveScheduledCheckFailureMessage,
  scheduledCheckDraftOf,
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
  test("starts with a time and without the login of GitHub", () => {
    expect(scheduledCheckDraftOf(null)).toEqual({
      cadence: "weekly",
      weekday: 1,
      monthDay: 1,
      time: "09:00",
      passGhLogin: false,
    });
  });

  test("starts from what the user decided", () => {
    expect(scheduledCheckDraftOf(SETTING)).toEqual({
      cadence: "monthly",
      weekday: 1,
      monthDay: 31,
      time: "09:05",
      passGhLogin: true,
    });
  });
});

describe("isScheduledCheckDraftChanged", () => {
  test.each([
    ["nothing is changed", {}, false],
    ["the cadence is changed", { cadence: "daily" }, true],
    ["the day of the week is changed", { weekday: 3 }, true],
    ["the day of the month is changed", { monthDay: 3 }, true],
    ["the time is changed", { time: "10:00" }, true],
    ["the login is switched", { passGhLogin: false }, true],
  ] as const)("when %s", (_name, changes, expected) => {
    expect(
      isScheduledCheckDraftChanged(
        { ...scheduledCheckDraftOf(SETTING), ...changes },
        SETTING,
      ),
    ).toBe(expected);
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
    ).toContain("今のコマンドを確認してから");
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

describe("runScheduledCheckFailureMessage", () => {
  test("tells why it could not be run", () => {
    expect(runScheduledCheckFailureMessage("network")).toBe(
      connectionFailureMessage("network"),
    );
    expect(runScheduledCheckFailureMessage("not_scheduled")).toBe(
      "この点検は無効になっています。有効にすると点検できます。",
    );
    expect(runScheduledCheckFailureMessage("previous_item_open")).toBe(
      "前回追加したタスクが終了していないので、点検できません。完了か中止にすると点検できます。",
    );
  });
});
