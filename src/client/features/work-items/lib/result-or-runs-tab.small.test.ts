import { describe, expect, test } from "bun:test";

import { resultOrRunsTab } from "@/client/features/work-items/lib/result-or-runs-tab";

describe("resultOrRunsTab", () => {
  test.each(["reported", "done"] as const)(
    "opens the result in the state %s",
    (status) => {
      expect(resultOrRunsTab(status)).toBe("result");
    },
  );

  test.each([
    "todo",
    "on_hold",
    "running",
    "paused",
    "awaiting_input",
    "in_review",
    "canceled",
    "failed",
  ] as const)("opens the runs in the state %s", (status) => {
    expect(resultOrRunsTab(status)).toBe("runs");
  });
});
