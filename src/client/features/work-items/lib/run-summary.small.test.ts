import { describe, expect, test } from "bun:test";

import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import {
  currentPullRequestOf,
  currentRunOf,
} from "@/client/features/work-items/lib/run-summary";

describe("currentRunOf", () => {
  const runs = [{ attempt: 2 }, { attempt: 1 }];

  test.each<WorkItemStatus>([
    "running",
    "in_review",
    "failed",
    "done",
    "canceled",
  ])("picks the newest run (%s)", (status) => {
    expect(currentRunOf(status, runs)).toEqual({ attempt: 2 });
  });

  test("has no current run while the item waits again", () => {
    expect(currentRunOf("todo", runs)).toBeUndefined();
  });

  test("has no current run before the first run", () => {
    expect(currentRunOf("running", [])).toBeUndefined();
  });
});

describe("currentPullRequestOf", () => {
  const PR_URL = "https://github.com/example/repo/pull/34";

  test("gives the pull request of the current run", () => {
    expect(currentPullRequestOf({ prNumber: 34, prUrl: PR_URL })).toEqual({
      number: 34,
      url: PR_URL,
    });
  });

  test.each<
    [string, { prNumber: number | null; prUrl: string | null } | undefined]
  >([
    ["no current run", undefined],
    ["no number", { prNumber: null, prUrl: PR_URL }],
    ["no URL", { prNumber: 34, prUrl: null }],
  ])("gives nothing (%s)", (_case, run) => {
    expect(currentPullRequestOf(run)).toBeUndefined();
  });
});
