import { describe, expect, test } from "bun:test";

import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import {
  acceptsActionClick,
  ACTION_ARRIVAL_GUARD_MS,
  type ActionLayout,
  actionLayoutOf,
  CANCELED_REVISION_MESSAGE,
  canceledMessage,
  confirmFailureOf,
  hidesResume,
  ITEM_ACTION_KEYWORDS,
  ITEM_ACTION_LABELS,
  type ItemAction,
  itemActionFailureOf,
  itemActionsOf,
  type RequestAvailability,
  requestAvailabilityOf,
  splitActionsForBar,
  splitActionsForPhone,
  uncancelFailureOf,
  withoutSplitRetry,
} from "@/client/features/work-items/lib/item-actions";

describe("itemActionsOf", () => {
  test.each([
    ["running", false, ["pause", "cancel"]],
    ["paused", false, ["resume", "cancel"]],
    ["paused", true, ["cancel"]],
    ["failed", false, ["retry", "cancel"]],
    ["awaiting_input", false, ["retry", "cancel"]],
    ["canceled", false, ["retry"]],
    ["todo", false, ["hold"]],
    ["on_hold", false, ["release"]],
    ["in_review", false, ["requestChanges", "closeAndCancel", "closeAndRetry"]],
    ["reported", false, ["confirm", "retry"]],
    ["merge_checking", false, ["confirm"]],
    ["awaiting_children", false, ["cancel"]],
    ["done", false, []],
  ] satisfies [WorkItemStatus, boolean, ItemAction[]][])(
    "offers the actions of the state (%s, resume hidden %s)",
    (status, resumeHidden, expected) => {
      expect(itemActionsOf(status, resumeHidden, "available", true)).toEqual(
        expected,
      );
    },
  );

  test.each([
    ["available", ["requestChanges", "closeAndCancel", "closeAndRetry"]],
    ["queued", ["requestChanges", "withdraw"]],
    ["unavailable", ["closeAndRetry", "closeAndCancel"]],
  ] satisfies [RequestAvailability, ItemAction[]][])(
    "offers the change request of an item in review (%s)",
    (request, expected) => {
      expect(itemActionsOf("in_review", false, request, true)).toEqual(
        expected,
      );
    },
  );

  test("offers only a retry for a reported item that has no result to confirm", () => {
    expect(itemActionsOf("reported", false, "available", false)).toEqual([
      "retry",
    ]);
  });

  test("offers nothing while an item only waits for the CI after the merge", () => {
    expect(itemActionsOf("merge_checking", false, "available", false)).toEqual(
      [],
    );
  });

  test("ignores the change request of an item that is not in review", () => {
    expect(itemActionsOf("running", false, "queued", true)).toEqual([
      "pause",
      "cancel",
    ]);
  });
});

describe("splitActionsForBar", () => {
  test.each([
    [
      ["requestChanges", "closeAndCancel", "closeAndRetry"],
      ["requestChanges", "closeAndCancel"],
      ["closeAndRetry"],
    ],
    [
      ["closeAndRetry", "closeAndCancel"],
      ["closeAndRetry", "closeAndCancel"],
      [],
    ],
    [["requestChanges", "withdraw"], ["requestChanges", "withdraw"], []],
    [["pause", "cancel"], ["pause", "cancel"], []],
    [["retry"], ["retry"], []],
    [[], [], []],
  ] satisfies [ItemAction[], ItemAction[], ItemAction[]][])(
    "keeps at most two in the bar and moves the rest to the menu (%p)",
    (actions, bar, overflow) => {
      expect(splitActionsForBar(actions)).toEqual({ bar, overflow });
    },
  );
});

describe("splitActionsForPhone", () => {
  test.each([
    [
      "in_review",
      ["requestChanges", "closeAndCancel", "closeAndRetry"],
      "requestChanges",
    ],
    ["in_review", ["requestChanges", "withdraw"], "requestChanges"],
    ["reported", ["confirm", "retry"], "confirm"],
    ["reported", ["retry"], "retry"],
    ["merge_checking", ["confirm"], "confirm"],
    ["paused", ["resume", "cancel"], "resume"],
    ["on_hold", ["release"], "release"],
    ["failed", ["retry", "cancel"], "retry"],
  ] satisfies [WorkItemStatus, ItemAction[], ItemAction][])(
    "floats the action that moves the task on (%s %p)",
    (status, actions, main) => {
      expect(splitActionsForPhone(status, actions)).toEqual({
        bar: [main],
        overflow: actions.filter((action) => action !== main),
      });
    },
  );

  test.each([
    // 答えるのは、「状況」のタブのカードである。
    ["awaiting_input", ["retry", "cancel"]],
    ["canceled", ["retry"]],
    // PR を閉じるので、目立たせない。
    ["in_review", ["closeAndRetry", "closeAndCancel"]],
    ["running", ["pause", "cancel"]],
    ["paused", ["cancel"]],
    ["todo", ["hold"]],
    ["done", []],
  ] satisfies [WorkItemStatus, ItemAction[]][])(
    "leaves the others to the menu (%s %p)",
    (status, actions) => {
      expect(splitActionsForPhone(status, actions)).toEqual({
        bar: [],
        overflow: actions,
      });
    },
  );
});

describe("requestAvailabilityOf", () => {
  test.each([
    [
      "an item without a request",
      { kind: "feature", changeRequest: null },
      "available",
    ],
    [
      "an item with a queued request",
      { kind: "bug", changeRequest: { content: "Rename it" } },
      "queued",
    ],
    ["a setup item", { kind: "setup", changeRequest: null }, "unavailable"],
  ] as const)("tells %s", (_case, item, expected) => {
    expect(requestAvailabilityOf(item)).toBe(expected);
  });
});

describe("withoutSplitRetry", () => {
  test("leaves out the retry of an item split into children only", () => {
    expect([
      withoutSplitRetry(["retry"], true),
      withoutSplitRetry(["retry", "cancel"], true),
      withoutSplitRetry(["cancel"], true),
      withoutSplitRetry(["retry"], false),
    ]).toEqual([[], ["cancel"], ["cancel"], ["retry"]]);
  });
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
      "a design that waits for a check",
      { resumeRequested: false, pauseReason: "design_review" },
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
    ["hold", "このタスクは、今は保留にできません。"],
    ["release", "このタスクは、今は保留を解けません。"],
    ["pause", "このタスクは、今は一時停止できません。"],
    ["resume", "このタスクは、今は再開できません。"],
    ["cancel", "このタスクは、今は中止できません。"],
    ["retry", "このタスクは、今はやり直せません。"],
    ["withdraw", "このタスクは、今は修正の依頼を取り消せません。"],
  ] as const)("reloads when the state changed (%s)", (action, message) => {
    expect(itemActionFailureOf(action, "conflict")).toEqual({
      reload: true,
      message,
    });
  });

  test("reloads when the item is gone", () => {
    expect(itemActionFailureOf("pause", "not_found").reload).toBe(true);
  });

  test("tells, as afkctl does, that an item split into children cannot be retried", () => {
    expect(itemActionFailureOf("retry", "split_not_retryable")).toEqual({
      reload: true,
      message: "サブタスクに分けたタスクはやり直せません。",
    });
  });

  test.each([
    ["hold", "保留にできませんでした。もう一度試してください。"],
    ["release", "保留を解けませんでした。もう一度試してください。"],
    ["pause", "一時停止できませんでした。もう一度試してください。"],
    ["resume", "再開できませんでした。もう一度試してください。"],
    ["cancel", "中止できませんでした。もう一度試してください。"],
    ["retry", "やり直せませんでした。もう一度試してください。"],
    ["withdraw", "修正の依頼を取り消せませんでした。もう一度試してください。"],
  ] as const)("asks to try again (%s)", (action, message) => {
    expect(itemActionFailureOf(action, "network")).toEqual({
      reload: false,
      message,
    });
  });

  test.each([
    ["pause", "一時停止できませんでした。もう一度試してください。"],
    ["resume", "再開できませんでした。もう一度試してください。"],
    ["cancel", "中止できませんでした。もう一度試してください。"],
    ["retry", "やり直せませんでした。もう一度試してください。"],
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
    [["pause", "cancel"], { key: "cancel", lead: ["pause"], cancel: "cancel" }],
    [
      ["resume", "cancel"],
      { key: "cancel", lead: ["resume"], cancel: "cancel" },
    ],
    [["cancel"], { key: "cancel", lead: [], cancel: "cancel" }],
    [["retry", "cancel"], { key: "cancel", lead: ["retry"], cancel: "cancel" }],
    [
      ["requestChanges", "closeAndCancel"],
      { key: "cancel", lead: ["requestChanges"], cancel: "closeAndCancel" },
    ],
    [
      ["closeAndRetry", "closeAndCancel"],
      { key: "cancel", lead: ["closeAndRetry"], cancel: "closeAndCancel" },
    ],
    [["retry"], { key: "retry", lead: ["retry"], cancel: null }],
    [[], { key: "", lead: [], cancel: null }],
  ] satisfies [ItemAction[], ActionLayout][])(
    "splits the actions into a lead and 中止 (%p)",
    (actions, expected) => {
      expect(actionLayoutOf(actions)).toEqual(expected);
    },
  );
});

describe("中止 of an item in review", () => {
  test("is named like the 中止 of the other states, which never share a state with it", () => {
    expect(ITEM_ACTION_LABELS.closeAndCancel).toBe(ITEM_ACTION_LABELS.cancel);
  });

  test("keeps the group key of the 中止 of a revision that is running", () => {
    expect(actionLayoutOf(["pause", "cancel"]).key).toBe(
      actionLayoutOf(["requestChanges", "closeAndCancel"]).key,
    );
  });

  test("can be found in the palette by the words of the 中止 and of closing the pull request", () => {
    expect(ITEM_ACTION_KEYWORDS.closeAndCancel).toEqual([
      "中止",
      "cancel",
      "PR を閉じる",
      "close",
    ]);
  });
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
      { reload: true, retry: false, message: "このタスクは見つかりません。" },
    ],
    [
      "conflict",
      {
        reload: true,
        retry: false,
        message: "このタスクは、もう元に戻せません。",
      },
    ],
    [
      "split_not_retryable",
      {
        reload: true,
        retry: false,
        message: "このタスクは、もう元に戻せません。",
      },
    ],
    [
      "network",
      {
        reload: false,
        retry: true,
        message: "元に戻せませんでした。もう一度試してください。",
      },
    ],
    [
      "server",
      {
        reload: false,
        retry: true,
        message: "元に戻せませんでした。もう一度試してください。",
      },
    ],
  ] as const)("decides how to report the failure (%s)", (reason, expected) => {
    expect(uncancelFailureOf(reason)).toEqual(expected);
  });
});

describe("CANCELED_REVISION_MESSAGE", () => {
  test("says that the revision was dropped, without a title to undo", () => {
    expect(CANCELED_REVISION_MESSAGE).toBe("修正を中止しました");
  });
});

describe("confirm action", () => {
  test("is named for what it does to the item", () => {
    expect(ITEM_ACTION_LABELS.confirm).toBe("完了にする");
  });

  test("can be found in the palette by the old and the new words", () => {
    expect(ITEM_ACTION_KEYWORDS.confirm).toEqual([
      "完了にする",
      "完了",
      "確認",
      "調査",
      "confirm",
      "done",
    ]);
  });
});

describe("confirmFailureOf", () => {
  test("reloads and says the result changed when the run is not the one that was read", () => {
    expect(
      confirmFailureOf({
        ok: false,
        reason: "conflict",
        conflict: "run_changed",
      }),
    ).toEqual({
      reload: true,
      message: "確認した結果から、今の結果が変わっています。",
    });
  });

  test("reloads and says the item cannot be completed when the state moved", () => {
    expect(
      confirmFailureOf({
        ok: false,
        reason: "conflict",
        conflict: "not_confirmable",
      }),
    ).toEqual({
      reload: true,
      message: "このタスクは、今は完了にできません。",
    });
  });

  test("reloads and says the item cannot be completed when it is gone", () => {
    expect(confirmFailureOf({ ok: false, reason: "not_found" })).toEqual({
      reload: true,
      message: "このタスクは、今は完了にできません。",
    });
  });

  test.each(["network", "server"] as const)(
    "asks to try again without reloading (%s)",
    (reason) => {
      expect(confirmFailureOf({ ok: false, reason })).toEqual({
        reload: false,
        message: "完了にできませんでした。もう一度試してください。",
      });
    },
  );
});
