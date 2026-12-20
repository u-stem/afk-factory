import { describe, expect, test } from "bun:test";

import {
  NOTICE_INITIAL,
  type NoticeEvent,
  noticeEventOf,
  type NoticeState,
  stepNotice,
} from "@/client/lib/outdated-notice";

const SHOWN: NoticeState = { shown: true, dismissedByPerson: false };
const HIDDEN_BY_OVERLAY = NOTICE_INITIAL;
const DISMISSED: NoticeState = { shown: false, dismissedByPerson: true };

// 状態、きっかけ、期待する次の状態と行うことの組。
const CASES: readonly (readonly [
  string,
  NoticeState,
  NoticeEvent,
  NoticeState,
  "show" | "hide" | "none",
])[] = [
  ["nothing shown and nothing blocks", NOTICE_INITIAL, "free", SHOWN, "show"],
  ["already shown and nothing blocks", SHOWN, "free", SHOWN, "none"],
  ["dismissed and nothing blocks", DISMISSED, "free", DISMISSED, "none"],
  ["shown and an overlay opens", SHOWN, "overlay", HIDDEN_BY_OVERLAY, "hide"],
  [
    "not shown and an overlay is open",
    NOTICE_INITIAL,
    "overlay",
    NOTICE_INITIAL,
    "none",
  ],
  ["dismissed and an overlay is open", DISMISSED, "overlay", DISMISSED, "none"],
  ["shown and the person dismisses it", SHOWN, "dismissed", DISMISSED, "none"],
  [
    "hidden by an overlay and the person dismisses it",
    NOTICE_INITIAL,
    "dismissed",
    DISMISSED,
    "none",
  ],
];

describe("stepNotice", () => {
  test.each(CASES)("handles %s", (_case, state, event, next, action) => {
    expect(stepNotice(state, event)).toEqual({ state: next, action });
  });

  test("shows again after an overlay hid it", () => {
    const hidden = stepNotice(SHOWN, "overlay").state;
    expect(stepNotice(hidden, "free").action).toBe("show");
  });

  test("does not show again after the person dismissed it, even after an overlay", () => {
    const dismissed = stepNotice(SHOWN, "dismissed").state;
    const afterOverlay = stepNotice(dismissed, "overlay").state;
    expect(stepNotice(afterOverlay, "free").action).toBe("none");
  });
});

describe("noticeEventOf", () => {
  test.each([
    ["nothing is open", { overlayOpen: false, away: false }, "free"],
    ["a dialog is open", { overlayOpen: true, away: false }, "overlay"],
    [
      "the veil of an away is shown",
      { overlayOpen: false, away: true },
      "overlay",
    ],
    ["both are open", { overlayOpen: true, away: true }, "overlay"],
  ] as const)("is %s", (_case, state, expected) => {
    expect(noticeEventOf(state)).toBe(expected);
  });
});
