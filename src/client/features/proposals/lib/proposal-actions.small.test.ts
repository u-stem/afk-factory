import { describe, expect, test } from "bun:test";

import {
  actionsOf,
  dismissedText,
  madeText,
  PROPOSAL_ACTION_LABELS,
  proposalName,
  reopenedText,
} from "@/client/features/proposals/lib/proposal-actions";

describe("actionsOf", () => {
  test.each(["critical", "again", "repeated", "once"] as const)(
    "offers to make a task or to let go of a proposal in %s",
    (section) => {
      expect(actionsOf(section)).toEqual(["make", "dismiss"]);
    },
  );

  test("offers no second task for a proposal that became one", () => {
    expect(actionsOf("linked")).toEqual(["dismiss"]);
  });

  test("offers to put a proposal that was let go back on the list", () => {
    expect(actionsOf("dismissed")).toEqual(["make", "reopen"]);
  });
});

test("names the actions", () => {
  expect(PROPOSAL_ACTION_LABELS).toEqual({
    make: "タスクにする",
    dismiss: "見送る",
    reopen: "一覧に戻す",
  });
});

test.each([
  [dismissedText(13), "提案 #13 を見送りました"],
  [reopenedText(13), "提案 #13 を一覧に戻しました"],
  [madeText(13, 94), "提案 #13 を AFK-94 にしました"],
  [proposalName(13), "提案 #13"],
])("says %p", (text, expected) => {
  expect(text).toBe(expected);
});
