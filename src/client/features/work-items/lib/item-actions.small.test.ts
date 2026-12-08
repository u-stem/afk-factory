import { describe, expect, test } from "bun:test";

import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import {
  acceptsActionClick,
  ACTION_ARRIVAL_GUARD_MS,
  type ActionLayout,
  actionLayoutOf,
  canceledMessage,
  hidesResume,
  type ItemAction,
  itemActionFailureOf,
  itemActionsOf,
  uncancelFailureOf,
} from "@/client/features/work-items/lib/item-actions";

describe("itemActionsOf", () => {
  test.each([
    ["running", false, ["pause", "cancel"]],
    ["paused", false, ["resume", "cancel"]],
    ["paused", true, ["cancel"]],
    ["failed", false, ["retry", "cancel"]],
    ["canceled", false, ["retry"]],
    ["todo", false, ["hold"]],
    ["on_hold", false, ["release"]],
    ["in_review", false, []],
    ["done", false, []],
  ] satisfies [WorkItemStatus, boolean, ItemAction[]][])(
    "offers the actions of the state (%s, resume hidden %s)",
    (status, resumeHidden, expected) => {
      expect(itemActionsOf(status, resumeHidden)).toEqual(expected);
    },
  );
});

describe("hidesResume", () => {
  test.each([
    ["no run", undefined, false],
    [
      "a pause by the user",
      { resumeRequested: false, pauseReason: "user" },
      false,
    ],
    [
      "a requested resume",
      { resumeRequested: true, pauseReason: "user" },
      true,
    ],
    [
      "CI files held",
      { resumeRequested: false, pauseReason: "ci_files_changed" },
      true,
    ],
    [
      "CI exposure",
      { resumeRequested: false, pauseReason: "ci_exposure" },
      true,
    ],
    [
      "waiting for the approval of a setup draft",
      { resumeRequested: false, pauseReason: "draft_approval" },
      true,
    ],
    [
      "the usage limit",
      { resumeRequested: false, pauseReason: "usage_limit" },
      false,
    ],
  ] as const)(
    "decides whether to hide the resume (%s)",
    (_case, run, expected) => {
      expect(hidesResume(run)).toBe(expected);
    },
  );
});

describe("itemActionFailureOf", () => {
  test.each([
    ["hold", "この項目は今、保留にできません。"],
    ["release", "この項目は今、保留を解けません。"],
    ["pause", "この項目は今、一時停止できません。"],
    ["resume", "この項目は今、再開できません。"],
    ["cancel", "この項目は今、中止できません。"],
    ["retry", "この項目は今、やり直せません。"],
  ] as const)("reloads when the state changed (%s)", (action, message) => {
    expect(itemActionFailureOf(action, "conflict")).toEqual({
      reload: true,
      message,
    });
  });

  test("reloads when the item is gone", () => {
    expect(itemActionFailureOf("pause", "not_found").reload).toBe(true);
  });

  test.each([
    ["hold", "保留にできませんでした。もう一度お試しください。"],
    ["release", "保留を解けませんでした。もう一度お試しください。"],
    ["pause", "一時停止できませんでした。もう一度お試しください。"],
    ["resume", "再開できませんでした。もう一度お試しください。"],
    ["cancel", "中止できませんでした。もう一度お試しください。"],
    ["retry", "やり直せませんでした。もう一度お試しください。"],
  ] as const)("asks to try again (%s)", (action, message) => {
    expect(itemActionFailureOf(action, "network")).toEqual({
      reload: false,
      message,
    });
  });

  test.each([
    ["pause", "一時停止できませんでした。もう一度お試しください。"],
    ["resume", "再開できませんでした。もう一度お試しください。"],
    ["cancel", "中止できませんでした。もう一度お試しください。"],
    ["retry", "やり直せませんでした。もう一度お試しください。"],
  ] as const)(
    "asks to try again after a server failure (%s)",
    (action, message) => {
      expect(itemActionFailureOf(action, "server")).toEqual({
        reload: false,
        message,
      });
    },
  );
});

describe("actionLayoutOf", () => {
  test.each([
    [["pause", "cancel"], { key: "cancel", lead: ["pause"], cancel: true }],
    [["resume", "cancel"], { key: "cancel", lead: ["resume"], cancel: true }],
    [["cancel"], { key: "cancel", lead: [], cancel: true }],
    [["retry", "cancel"], { key: "cancel", lead: ["retry"], cancel: true }],
    [["retry"], { key: "retry", lead: ["retry"], cancel: false }],
    [[], { key: "", lead: [], cancel: false }],
  ] satisfies [ItemAction[], ActionLayout][])(
    "splits the actions into a lead and 中止 (%p)",
    (actions, expected) => {
      expect(actionLayoutOf(actions)).toEqual(expected);
    },
  );
});

describe("acceptsActionClick", () => {
  test.each([
    ["a keyboard press right after the swap", 0, 0, true],
    ["the second click of a double-click", 2, Infinity, false],
    [
      "a pointer click right after the swap",
      1,
      ACTION_ARRIVAL_GUARD_MS - 1,
      false,
    ],
    ["a pointer click after the guard", 1, ACTION_ARRIVAL_GUARD_MS, true],
    [
      "a pointer click on a button there since the page opened",
      1,
      Infinity,
      true,
    ],
  ] as const)(
    "accepts or refuses the press (%s)",
    (_, detail, sinceArrivalMs, expected) => {
      expect(acceptsActionClick(detail, sinceArrivalMs)).toBe(expected);
    },
  );
});

describe("canceledMessage", () => {
  test("quotes the canceled item and keeps the verb apart", () => {
    expect(canceledMessage("Add search")).toEqual({
      quoted: "Add search",
      after: "を中止しました",
    });
  });
});

describe("uncancelFailureOf", () => {
  test.each([
    [
      "not_found",
      { reload: true, retry: false, message: "この項目は見つかりません。" },
    ],
    [
      "conflict",
      {
        reload: true,
        retry: false,
        message: "この項目は、もう元に戻せません。",
      },
    ],
    [
      "network",
      {
        reload: false,
        retry: true,
        message: "元に戻せませんでした。もう一度お試しください。",
      },
    ],
    [
      "server",
      {
        reload: false,
        retry: true,
        message: "元に戻せませんでした。もう一度お試しください。",
      },
    ],
  ] as const)("decides how to report the failure (%s)", (reason, expected) => {
    expect(uncancelFailureOf(reason)).toEqual(expected);
  });
});
