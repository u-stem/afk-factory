import { describe, expect, test } from "bun:test";

import type { WorkItemStatus } from "@/server/domain/work-item";
import {
  canTransition,
  isStatusChangeReason,
} from "@/server/domain/work-item-status";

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
  ["awaiting_input", "running"],
  ["awaiting_input", "todo"],
  ["awaiting_input", "canceled"],
  ["awaiting_input", "done"],
  ["paused", "running"],
  ["paused", "canceled"],
  ["paused", "in_review"],
  ["paused", "done"],
  ["in_review", "running"],
  ["in_review", "done"],
  ["in_review", "canceled"],
  ["reported", "done"],
  ["reported", "todo"],
  ["failed", "todo"],
  ["failed", "canceled"],
  ["canceled", "todo"],
  ["canceled", "paused"],
  ["canceled", "failed"],
  ["canceled", "awaiting_input"],
];

describe("canTransition", () => {
  test.each(ALLOWED)("allows %s to %s", (from, to) => {
    expect(canTransition(from, to)).toBe(true);
  });

  test.each<[WorkItemStatus, WorkItemStatus]>([
    ["todo", "in_review"],
    ["todo", "paused"],
    ["on_hold", "running"],
    ["running", "on_hold"],
    ["failed", "on_hold"],
    ["running", "todo"],
    ["paused", "todo"],
    ["paused", "failed"],
    ["done", "todo"],
    ["in_review", "failed"],
    ["in_review", "paused"],
    ["failed", "running"],
    ["failed", "paused"],
    ["todo", "reported"],
    ["paused", "reported"],
    ["in_review", "reported"],
    ["reported", "running"],
    ["reported", "canceled"],
    ["reported", "failed"],
    ["reported", "in_review"],
    ["awaiting_input", "in_review"],
    ["awaiting_input", "failed"],
    ["awaiting_input", "paused"],
    ["awaiting_input", "reported"],
    ["awaiting_input", "on_hold"],
    ["todo", "awaiting_input"],
    ["paused", "awaiting_input"],
    ["failed", "awaiting_input"],
    ["in_review", "awaiting_input"],
  ])("rejects %s to %s", (from, to) => {
    expect(canTransition(from, to)).toBe(false);
  });
});

describe("isStatusChangeReason", () => {
  test.each([
    ["a failure kind", "checks_failed"],
    ["the reason of a person giving input", "input_given"],
    ["the reason of a cancel", "cancel"],
    ["the reason of completing without a change", "no_change_needed"],
    ["the reason of completing a review without findings", "review_clean"],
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
