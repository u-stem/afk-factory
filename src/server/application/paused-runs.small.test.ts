import { describe, expect, test } from "bun:test";

import {
  autoResumeAtMs,
  autoResumeReadyAtMs,
  countGateReviews,
  createResumingAfterStop,
  livePausedRuns,
  resumesAfterStop,
  resumesByItself,
  usageLimitEndsMs,
} from "@/server/application/paused-runs";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { PausedRun, Run } from "@/server/application/ports/run-repository";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { MAX_AUTO_RESUMES_AFTER_STOP } from "@/server/domain/run";
import { UNKNOWN_RESET_WAIT_MS } from "@/server/domain/usage-limit";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-04T09:00:00.000Z");

function pausedRun(id: string, workItemId: string): Run {
  return {
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId,
    attempt: 1,
    repository: "acme/web",
    branch: `feature/afk-${id}`,
    startedAt: NOW,
    startSha: "a".repeat(40),
    phase: "implementing",
    fixCount: 0,
    result: "paused",
    failureKind: null,
    failureDetail: null,
    failedCheck: null,
    finishedAt: null,
    activeMs: 0,
    costUsd: 0,
    sessionId: null,
    prNumber: null,
    prUrl: null,
    extensions: null,
    pauseReason: "user",
    pausedAt: NOW,
    resumeAt: null,
    resumeRequestedAt: null,
    pausedMs: 0,
    defaultBranch: null,
    heldSha: null,
    heldAt: null,
    pushAllowedSha: null,
    pushAllowedAt: null,
    closeReason: null,
    humanCommitCount: null,
    originRunId: null,
    continuesRunId: null,
    baseSha: null,
    pushedSha: null,
    report: null,
    reportUnreadable: false,
    reviewReport: null,
    reviewReportUnreadable: false,
    changeSummary: null,
    risk: null,
    targetSha: null,
    conflictHeadSha: null,
  };
}

function itemWith(status: WorkItemStatus): WorkItem {
  return {
    id: "item",
    source: "ui",
    number: 1,
    title: "t",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status,
    createdAt: NOW,
    updatedAt: NOW,
    position: 0,
    effectiveProductId: null,
  };
}

describe("livePausedRuns", () => {
  test.each([
    ["a paused item", "paused", ["run-1"]],
    ["an item that moved on", "canceled", []],
  ] as const)(
    "keeps only the runs of paused items (%s)",
    (_case, status, expected) => {
      const runs = livePausedRuns({
        runs: { listPaused: () => [pausedRun("run-1", "item-1")] },
        workItems: { findById: () => itemWith(status) },
      });

      expect(runs.map((run) => run.id)).toEqual([...expected]);
    },
  );

  test("keeps the count of automatic resumes of each run", () => {
    const runs = livePausedRuns({
      runs: {
        listPaused: () => [{ ...pausedRun("run-1", "item-1"), autoResumes: 2 }],
      },
      workItems: { findById: () => itemWith("paused") },
    });

    expect(runs.map((run) => run.autoResumes)).toEqual([2]);
  });

  test("drops the runs of deleted items", () => {
    const runs = livePausedRuns({
      runs: { listPaused: () => [pausedRun("run-1", "item-1")] },
      workItems: { findById: () => undefined },
    });

    expect(runs).toEqual([]);
  });
});

const LATER = new Date("2026-12-04T10:00:00.000Z");

const REJECTED: RateLimitInfo = {
  status: "rejected",
  resetsAt: LATER,
  limitType: "five_hour",
  windows: [{ key: "five_hour", utilization: 1, resetsAt: LATER }],
};

function limited(resumeAt: Date | null): Run {
  return {
    ...pausedRun("run-u", "item-u"),
    pauseReason: "usage_limit",
    resumeAt,
  };
}

describe("usageLimitEndsMs", () => {
  test("takes the end from a rejected report", () => {
    expect(usageLimitEndsMs({ info: REJECTED, recordedAt: NOW }, [])).toEqual([
      LATER.getTime(),
    ]);
  });

  test("ignores a report that still allows use", () => {
    expect(
      usageLimitEndsMs(
        { info: { ...REJECTED, status: "allowed_warning" }, recordedAt: NOW },
        [],
      ),
    ).toEqual([]);
  });

  test("takes the end from a usage-limit pause", () => {
    expect(usageLimitEndsMs(null, [limited(LATER)])).toEqual([LATER.getTime()]);
  });

  test("ignores a pause for another reason", () => {
    expect(usageLimitEndsMs(null, [pausedRun("run-1", "item-1")])).toEqual([]);
  });

  test("takes the end kept by a user pause that undid a canceled usage-limit pause", () => {
    expect(
      usageLimitEndsMs(null, [
        { ...pausedRun("run-1", "item-1"), resumeAt: LATER },
      ]),
    ).toEqual([LATER.getTime()]);
  });
});

describe("autoResumeAtMs", () => {
  test("waits from the pause when the reset time is unknown", () => {
    expect(autoResumeAtMs(limited(null))).toBe(
      NOW.getTime() + UNKNOWN_RESET_WAIT_MS,
    );
  });

  test("does not resume a usage-limit pause without a pause time", () => {
    expect(autoResumeAtMs({ ...limited(LATER), pausedAt: null })).toBeNull();
  });
});

// ファクトリーが止まって一時停止にした実行。再開した回数を指せる。
function stopped(autoResumes?: number): PausedRun {
  return {
    ...pausedRun("run-s", "item-s"),
    pauseReason: "factory_stopped",
    ...(autoResumes === undefined ? {} : { autoResumes }),
  };
}

describe("autoResumeReadyAtMs", () => {
  test("is the reset time of a usage-limit pause", () => {
    expect(autoResumeReadyAtMs(limited(LATER))).toBe(LATER.getTime());
  });

  test("is the pause time of a pause by a stopped factory", () => {
    expect(autoResumeReadyAtMs(stopped(0))).toBe(NOW.getTime());
  });

  test("is the epoch for a stopped factory whose pause time is unknown", () => {
    expect(autoResumeReadyAtMs({ ...stopped(0), pausedAt: null })).toBe(0);
  });

  test("counts a run that was never resumed as resumable", () => {
    expect(autoResumeReadyAtMs(stopped())).toBe(NOW.getTime());
  });

  test("is still resumable one resume short of the limit", () => {
    expect(autoResumeReadyAtMs(stopped(MAX_AUTO_RESUMES_AFTER_STOP - 1))).toBe(
      NOW.getTime(),
    );
  });

  test("is null once the factory resumed the run as often as allowed", () => {
    expect(
      autoResumeReadyAtMs(stopped(MAX_AUTO_RESUMES_AFTER_STOP)),
    ).toBeNull();
  });

  test("is null for a pause by the user", () => {
    expect(autoResumeReadyAtMs(pausedRun("run-p", "item-p"))).toBeNull();
  });
});

describe("resumesAfterStop", () => {
  test("is true while the allowance is left and auto run is on", () => {
    expect(resumesAfterStop(stopped(0), true)).toBe(true);
  });

  test("is false while auto run is off", () => {
    expect(resumesAfterStop(stopped(0), false)).toBe(false);
  });

  test("is false once the allowance is used up", () => {
    expect(resumesAfterStop(stopped(MAX_AUTO_RESUMES_AFTER_STOP), true)).toBe(
      false,
    );
  });

  test("is false once the user asked to resume, since the user resumes it", () => {
    expect(
      resumesAfterStop({ ...stopped(0), resumeRequestedAt: NOW }, true),
    ).toBe(false);
  });

  test("is false for a usage-limit pause", () => {
    expect(resumesAfterStop(limited(LATER), true)).toBe(false);
  });
});

describe("createResumingAfterStop", () => {
  const readWith = (autoRun: boolean) =>
    createResumingAfterStop({
      runs: {
        listPaused: () => [
          stopped(0),
          { ...stopped(MAX_AUTO_RESUMES_AFTER_STOP), id: "run-spent" },
          { ...pausedRun("run-user", "item-user") },
        ],
      },
      settings: { get: () => ({ ...DEFAULT_FACTORY_SETTINGS, autoRun }) },
    })();

  test("names the runs that the factory resumes by itself", () => {
    expect([...readWith(true)]).toEqual(["run-s"]);
  });

  test("names none while auto run is off", () => {
    expect([...readWith(false)]).toEqual([]);
  });
});

describe("resumesByItself", () => {
  test("resumes a pause by a stopped factory while the allowance is left", () => {
    expect(resumesByItself(stopped(1))).toBe(true);
  });

  test("does not resume a pause by a stopped factory after the allowance", () => {
    expect(resumesByItself(stopped(MAX_AUTO_RESUMES_AFTER_STOP))).toBe(false);
  });

  test("resumes a usage-limit pause when the limit lifts", () => {
    expect(resumesByItself(limited(LATER))).toBe(true);
  });

  test("resumes a pause that the user asked to resume", () => {
    expect(
      resumesByItself({
        ...pausedRun("run-r", "item-r"),
        resumeRequestedAt: NOW,
      }),
    ).toBe(true);
  });

  test("does not resume a pause by the user that nobody asked to resume", () => {
    expect(resumesByItself(pausedRun("run-p", "item-p"))).toBe(false);
  });

  test("does not resume a pause that waits for a CI approval", () => {
    expect(
      resumesByItself({
        ...pausedRun("run-c", "item-c"),
        pauseReason: "ci_files_changed",
      }),
    ).toBe(false);
  });
});

describe("resumesByItself for the gate after the design", () => {
  test("does not resume a pause that waits for the approval of a design", () => {
    expect(
      resumesByItself({
        ...pausedRun("run-d", "item-d"),
        pauseReason: "design_review",
      }),
    ).toBe(false);
  });

  test("does not resume it when the usage limit lifts", () => {
    expect(
      resumesByItself({
        ...limited(LATER),
        pauseReason: "design_review",
      }),
    ).toBe(false);
  });
});

describe("countGateReviews", () => {
  const waiting = (id: string) => ({
    ...pausedRun(id, `item-${id}`),
    pauseReason: "design_review" as const,
  });

  test("counts the runs that wait at the gate after the design", () => {
    expect(countGateReviews([waiting("a"), waiting("b")])).toBe(2);
  });

  test("leaves out a run whose approval asked to resume", () => {
    expect(
      countGateReviews([{ ...waiting("a"), resumeRequestedAt: NOW }]),
    ).toBe(0);
  });

  test("leaves out the pauses for other reasons", () => {
    expect(
      countGateReviews([
        pausedRun("c", "item-c"),
        { ...pausedRun("d", "item-d"), pauseReason: "ci_files_changed" },
      ]),
    ).toBe(0);
  });
});
