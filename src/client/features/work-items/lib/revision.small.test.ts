import { describe, expect, test } from "bun:test";

import {
  queuedAttemptNumber,
  REVISION_STREAK_FROM,
  revisionStreak,
  revisionStreakNotice,
} from "@/client/features/work-items/lib/revision";

type RunOrigin = Parameters<typeof revisionStreak>[0][number];

function implementation(attempt: number): RunOrigin {
  return { id: `run-${attempt}`, attempt, originRunId: null };
}

function revision(attempt: number, originAttempt: number): RunOrigin {
  return {
    id: `run-${attempt}`,
    attempt,
    originRunId: `run-${originAttempt}`,
  };
}

describe("revisionStreak", () => {
  test("counts the revisions of the pull request, whatever came of them", () => {
    const runs = [revision(3, 1), revision(2, 1), implementation(1)];

    expect(revisionStreak(runs)).toBe(2);
  });

  test("does not count the revisions of a pull request that was closed", () => {
    const runs = [
      revision(4, 3),
      implementation(3),
      revision(2, 1),
      implementation(1),
    ];

    expect(revisionStreak(runs)).toBe(1);
  });

  test("is zero for the run that made the pull request", () => {
    expect(revisionStreak([implementation(1)])).toBe(0);
  });

  test("is zero without runs", () => {
    expect(revisionStreak([])).toBe(0);
  });

  test("is zero when only revisions are left", () => {
    expect(revisionStreak([revision(2, 1)])).toBe(0);
  });
});

describe("revisionStreakNotice", () => {
  test("says how many revisions went on once there are three", () => {
    const runs = [
      revision(4, 1),
      revision(3, 1),
      revision(2, 1),
      implementation(1),
    ];

    expect(revisionStreakNotice(runs)).toBe(
      "修正が 3 回続いています。PR を閉じてやり直すと、最初から作り直せます",
    );
  });

  test("counts up with the revisions", () => {
    const runs = [
      revision(5, 1),
      revision(4, 1),
      revision(3, 1),
      revision(2, 1),
      implementation(1),
    ];

    expect(revisionStreakNotice(runs)).toContain("修正が 4 回続いています");
  });

  test("stays quiet below the threshold", () => {
    const runs = [revision(3, 1), revision(2, 1), implementation(1)];

    expect(revisionStreakNotice(runs)).toBeUndefined();
  });

  test("starts at three", () => {
    expect(REVISION_STREAK_FROM).toBe(3);
  });
});

describe("queuedAttemptNumber", () => {
  test("follows the largest attempt", () => {
    expect(queuedAttemptNumber([{ attempt: 2 }, { attempt: 1 }])).toBe(3);
  });

  test("is the first attempt without runs", () => {
    expect(queuedAttemptNumber([])).toBe(1);
  });
});
