import { describe, expect, test } from "bun:test";

import type { WorkItemStatus } from "@/server/domain/work-item";
import { canTransition } from "@/server/domain/work-item-status";

const ALLOWED: readonly [WorkItemStatus, WorkItemStatus][] = [
  ["todo", "running"],
  ["running", "in_review"],
  ["running", "failed"],
  ["in_review", "done"],
  ["in_review", "canceled"],
  ["failed", "todo"],
  ["canceled", "todo"],
];

describe("canTransition", () => {
  test.each(ALLOWED)("allows %s to %s", (from, to) => {
    expect(canTransition(from, to)).toBe(true);
  });

  test.each<[WorkItemStatus, WorkItemStatus]>([
    ["todo", "in_review"],
    ["running", "todo"],
    ["done", "todo"],
    ["in_review", "failed"],
    ["failed", "running"],
  ])("rejects %s to %s", (from, to) => {
    expect(canTransition(from, to)).toBe(false);
  });
});
