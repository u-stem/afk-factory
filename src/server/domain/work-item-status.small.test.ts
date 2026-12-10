import { describe, expect, test } from "bun:test";

import type { WorkItemStatus } from "@/server/domain/work-item";
import { canTransition } from "@/server/domain/work-item-status";

const ALLOWED: readonly [WorkItemStatus, WorkItemStatus][] = [
  ["todo", "running"],
  ["todo", "on_hold"],
  ["todo", "canceled"],
  ["on_hold", "todo"],
  ["on_hold", "canceled"],
  ["running", "paused"],
  ["running", "in_review"],
  ["running", "reported"],
  ["running", "done"],
  ["running", "failed"],
  ["running", "canceled"],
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
  ])("rejects %s to %s", (from, to) => {
    expect(canTransition(from, to)).toBe(false);
  });
});
