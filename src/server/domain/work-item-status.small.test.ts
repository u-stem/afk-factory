import { describe, expect, test } from "bun:test";

import {
  WORK_ITEM_STATUSES,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import {
  canTransition,
  isStatusChangeReason,
} from "@/server/domain/work-item-status";

// 遷移表が履歴に書いてよいとする組を、すべて並べる。表の写しではなく、期待の一覧として手で持つ。
// 一覧にない組は、すべて断る側として確かめる。
const ALLOWED: readonly [WorkItemStatus, WorkItemStatus][] = [
  ["todo", "running"],
  ["todo", "on_hold"],
  ["todo", "canceled"],
  ["todo", "done"],
  ["on_hold", "todo"],
  ["on_hold", "canceled"],
  ["on_hold", "done"],
  ["running", "paused"],
  ["running", "in_review"],
  ["running", "reported"],
  ["running", "done"],
  ["running", "failed"],
  ["running", "canceled"],
  ["running", "awaiting_input"],
  ["running", "merge_checking"],
  ["awaiting_input", "running"],
  ["awaiting_input", "todo"],
  ["awaiting_input", "canceled"],
  ["awaiting_input", "done"],
  ["paused", "running"],
  ["paused", "canceled"],
  ["paused", "in_review"],
  ["paused", "merge_checking"],
  ["paused", "done"],
  // 状態は変えず、履歴の1行だけを残す組(push の承認、門の文書の承認、門のやり直し)。
  ["paused", "paused"],
  ["in_review", "running"],
  ["in_review", "merge_checking"],
  ["in_review", "done"],
  ["in_review", "canceled"],
  ["reported", "done"],
  ["reported", "todo"],
  ["merge_checking", "done"],
  // 分ける案のある設計の承認と、サブタスクの完了と、人の中止。
  ["paused", "awaiting_children"],
  ["awaiting_children", "done"],
  ["awaiting_children", "canceled"],
  ["failed", "todo"],
  ["failed", "canceled"],
  ["canceled", "todo"],
  ["canceled", "paused"],
  ["canceled", "failed"],
  ["canceled", "awaiting_input"],
  ["canceled", "awaiting_children"],
];

// 状態の全組(11 x 11)から、許す組を除いたもの。
const REJECTED: readonly [WorkItemStatus, WorkItemStatus][] =
  WORK_ITEM_STATUSES.flatMap((from) =>
    WORK_ITEM_STATUSES.map((to): [WorkItemStatus, WorkItemStatus] => [
      from,
      to,
    ]),
  ).filter(
    ([from, to]) =>
      !ALLOWED.some(
        ([allowedFrom, allowedTo]) => allowedFrom === from && allowedTo === to,
      ),
  );

describe("canTransition", () => {
  // 許す組に重複があると、断る側の数が減り、全組を確かめたことにならない。
  test("checks every pair of statuses exactly once", () => {
    expect(ALLOWED.length + REJECTED.length).toBe(
      WORK_ITEM_STATUSES.length ** 2,
    );
  });

  test.each(ALLOWED)("allows %s to %s", (from, to) => {
    expect(canTransition(from, to)).toBe(true);
  });

  test.each(REJECTED)("rejects %s to %s", (from, to) => {
    expect(canTransition(from, to)).toBe(false);
  });

  test.each(["retry", "rereview", "undo_cancel"] as const)(
    "rejects done to todo with another reason (%s)",
    (reason) => {
      expect(canTransition("done", "todo", reason)).toBe(false);
    },
  );

  test("opens no other pair with the reason of asking for the skipped re-review", () => {
    expect(
      REJECTED.filter(([from, to]) =>
        canTransition(from, to, "rereview_requested"),
      ),
    ).toEqual([["done", "todo"]]);
  });
});

describe("isStatusChangeReason", () => {
  test.each([
    ["a failure kind", "checks_failed"],
    ["the reason of a person giving input", "input_given"],
    ["the reason of a cancel", "cancel"],
    ["the reason of completing without a change", "no_change_needed"],
    ["the reason of completing a review without findings", "review_clean"],
    ["the reason of completing a review after nits", "review_nits_fixed"],
    ["the reason of asking for the skipped re-review", "rereview_requested"],
    ["the reason of completing an audit without findings", "audit_clean"],
    [
      "the reason of completing an audit that only the factory is to fix",
      "audit_recorded",
    ],
  ])("accepts %s", (_case, value) => {
    expect(isStatusChangeReason(value)).toBe(true);
  });

  test.each([
    ["an unknown value", "exploded"],
    ["a status", "running"],
  ])("rejects %s", (_case, value) => {
    expect(isStatusChangeReason(value)).toBe(false);
  });
});
