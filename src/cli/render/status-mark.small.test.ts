import { describe, expect, test } from "bun:test";

import { SECTION_MARKS, statusMarkOf } from "@/cli/render/status-mark";
import type { WorkItemStatus } from "@/shared/api-types";

describe("statusMarkOf", () => {
  test.each([
    ["awaiting_input", "attention"],
    ["in_review", "attention"],
    ["reported", "attention"],
    ["failed", "failed"],
    ["running", "running"],
    ["merge_checking", "running"],
    ["paused", "idle"],
    ["todo", "idle"],
    ["on_hold", "idle"],
    ["done", "done"],
    ["canceled", "idle"],
  ] as const satisfies readonly (readonly [WorkItemStatus, string])[])(
    "gives the mark of the list to a status (%s)",
    (status, kind) => {
      expect(statusMarkOf({ status })).toBe(kind);
    },
  );

  test("keeps the mark of the queue for a queued item whatever it waits for", () => {
    const item = { status: "todo", startBlocker: "ci_running" } as const;

    expect(statusMarkOf(item)).toBe("idle");
  });

  test.each([
    [{ status: "merge_checking", postMergeProblem: "ci_failed" }, "attention"],
    [{ status: "merge_checking", postMergeProblem: null }, "running"],
    [
      {
        status: "awaiting_children",
        childrenProgress: { done: 1, total: 3, stalled: true, trashed: false },
      },
      "attention",
    ],
    [
      {
        status: "awaiting_children",
        childrenProgress: { done: 1, total: 3, stalled: false, trashed: false },
      },
      "running",
    ],
  ] as const)(
    "asks for a person only when a person has to decide (%j)",
    (item, kind) => {
      expect(statusMarkOf(item)).toBe(kind);
    },
  );

  test("counts a review that waits for a fix as running", () => {
    expect(
      statusMarkOf({ status: "reported", findingFixWait: "fix_running" }),
    ).toBe("running");
  });

  test.each([
    { status: "reported", findingFixWait: "rereview_pending" },
    {
      status: "in_review",
      factoryWait: { reason: "reviewing", reviewNumber: 125 },
    },
  ] as const)(
    "gives a waiting item the mark of the section that it is listed in (%j)",
    (item) => {
      expect(statusMarkOf(item)).toBe(SECTION_MARKS.waiting);
    },
  );
});
