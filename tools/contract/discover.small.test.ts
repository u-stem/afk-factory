import { describe, expect, test } from "bun:test";

import type { CommitCheck } from "@/server/domain/commit-checks";

import { jobToRead } from "./discover";

const DAY_MS = 24 * 60 * 60 * 1000;

function check(
  id: number,
  outcome: CommitCheck["outcome"],
  daysAgo: number | null = 1,
): CommitCheck {
  return {
    name: `job-${id}`,
    outcome,
    job: {
      id,
      runId: 1,
      startedAt: null,
      completedAt:
        daysAgo === null ? null : new Date(Date.now() - daysAgo * DAY_MS),
    },
  };
}

// PR の番号ごとのチェックから選ぶ。
function choose(checks: Readonly<Record<number, readonly CommitCheck[]>>) {
  return jobToRead(
    {
      comments: {
        readPullRequestHead: async (_repository, number) => ({
          ok: true,
          value: { id: String(number), state: "OPEN", headSha: "a" },
        }),
      },
      reviewPullRequests: {
        readHeadChecks: async (id) => ({
          ok: true,
          value: {
            state: "open",
            headSha: "a",
            checks: checks[Number(id)] ?? [],
            omitted: 0,
            rollupPending: false,
          },
        }),
      },
    },
    "acme/blog",
    Object.keys(checks).map(Number),
  );
}

describe("the job whose log the contract check reads", () => {
  test("is a failed one, even when an earlier pull request has a passed one", async () => {
    expect(
      await choose({ 1: [check(1, "success")], 2: [check(2, "failure")] }),
    ).toBe(2);
  });

  test("is the first passed one when none failed", async () => {
    expect(
      await choose({
        1: [check(1, "skipped"), check(2, "success")],
        2: [check(3, "success")],
      }),
    ).toBe(2);
  });

  test("is never one that is running, without a log, or too old to have one", async () => {
    await expect(
      choose({
        1: [
          check(1, "in_progress", null),
          check(2, "failure", 100),
          { name: "legacy", outcome: "failure" },
        ],
      }),
    ).rejects.toThrow("acme/blog has no finished job whose log can be read");
  });
});
