import { describe, expect, test } from "bun:test";

import { statusMarkOf } from "@/cli/render/status-mark";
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

  test("counts a review that waits for a fix as running", () => {
    expect(
      statusMarkOf({ status: "reported", findingFixWait: "fix_running" }),
    ).toBe("running");
  });
});
