import { describe, expect, test } from "bun:test";

import {
  autoResumeAtMs,
  autoResumeReadyAtMs,
  countGateReviews,
  createStopResumes,
  livePausedRuns,
  resumesByItself,
  stopResumeOf,
  usageLimitEndsMs,
} from "@/server/application/paused-runs";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { PausedRun } from "@/server/application/ports/run-repository";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import {
  MAX_AUTO_RESUME_AGE_MS,
  MAX_AUTO_RESUMES_AFTER_STOP,
} from "@/server/domain/run";
import { UNKNOWN_RESET_WAIT_MS } from "@/server/domain/usage-limit";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-04T09:00:00.000Z");

function pausedRun(id: string, workItemId: string): PausedRun {
  return {
    autoResumes: 0,
    lastRequestedModel: null,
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
    pushAllowedEntry: null,
    closeReason: null,
    closeEntry: null,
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
    autoReviewReasons: null,
    targetSha: null,
    conflictHeadSha: null,
    placeKind: null,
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
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [{ key: "five_hour", utilization: 1, resetsAt: LATER }],
};

function limited(resumeAt: Date | null): PausedRun {
  return {
    ...pausedRun("run-u", "item-u"),
    pauseReason: "usage_limit",
    resumeAt,
  };
}

const CLAUDE_ONLY = { claude: true, codex: false };
const CODEX_ONLY = { claude: false, codex: true };
const BOTH = { claude: true, codex: true };

describe("usageLimitEndsMs", () => {
  test("takes the end from a rejected report", () => {
    expect(
      usageLimitEndsMs({ info: REJECTED, recordedAt: NOW }, [], CLAUDE_ONLY),
    ).toEqual([LATER.getTime()]);
  });

  test("ignores a report that still allows use", () => {
    expect(
      usageLimitEndsMs(
        { info: { ...REJECTED, status: "allowed_warning" }, recordedAt: NOW },
        [],
        CLAUDE_ONLY,
      ),
    ).toEqual([]);
  });

  test("takes the end from a usage-limit pause", () => {
    expect(usageLimitEndsMs(null, [limited(LATER)], CLAUDE_ONLY)).toEqual([
      LATER.getTime(),
    ]);
  });

  test("ignores a pause for another reason", () => {
    expect(
      usageLimitEndsMs(null, [pausedRun("run-1", "item-1")], CLAUDE_ONLY),
    ).toEqual([]);
  });

  test("takes the end kept by a user pause that undid a canceled usage-limit pause", () => {
    expect(
      usageLimitEndsMs(
        null,
        [{ ...pausedRun("run-1", "item-1"), resumeAt: LATER }],
        CLAUDE_ONLY,
      ),
    ).toEqual([LATER.getTime()]);
  });

  // モデルを替えた人を、もう使わない CLI の枠が戻るまで待たせない。
  test.each([
    ["codex while both are used", "gpt-6.2-sol", BOTH, [LATER.getTime()]],
    ["codex no longer with claude alone", "gpt-6.2-sol", CLAUDE_ONLY, []],
    ["claude while both are used", "opus", BOTH, [LATER.getTime()]],
    ["claude no longer with codex alone", null, CODEX_ONLY, []],
  ] as const)(
    "heeds a pause for the limit of %s",
    (_case, lastRequestedModel, clis, ends) => {
      const run = { ...limited(LATER), lastRequestedModel };

      expect(usageLimitEndsMs(null, [run], clis)).toEqual([...ends]);
    },
  );

  test("ignores the report of claude with codex alone", () => {
    expect(
      usageLimitEndsMs({ info: REJECTED, recordedAt: NOW }, [], CODEX_ONLY),
    ).toEqual([]);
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
function stopped(autoResumes = 0): PausedRun {
  return {
    ...pausedRun("run-s", "item-s"),
    pauseReason: "factory_stopped",
    autoResumes,
  };
}

// 止めた時刻から、長さの上限ちょうどと、1ミリ秒だけ過ぎた時刻。
const AT_LIMIT = new Date(NOW.getTime() + MAX_AUTO_RESUME_AGE_MS);
const PAST_LIMIT = new Date(AT_LIMIT.getTime() + 1);

describe("autoResumeReadyAtMs", () => {
  test("is the reset time of a usage-limit pause", () => {
    expect(autoResumeReadyAtMs(limited(LATER), NOW)).toBe(LATER.getTime());
  });

  test("is the pause time of a pause by a stopped factory", () => {
    expect(autoResumeReadyAtMs(stopped(0), NOW)).toBe(NOW.getTime());
  });

  test("is null for a stopped factory whose pause time is unknown", () => {
    expect(
      autoResumeReadyAtMs({ ...stopped(0), pausedAt: null }, NOW),
    ).toBeNull();
  });

  test("is still resumable one resume short of the limit", () => {
    expect(
      autoResumeReadyAtMs(stopped(MAX_AUTO_RESUMES_AFTER_STOP - 1), NOW),
    ).toBe(NOW.getTime());
  });

  test("is null once the factory resumed the run as often as allowed", () => {
    expect(
      autoResumeReadyAtMs(stopped(MAX_AUTO_RESUMES_AFTER_STOP), NOW),
    ).toBeNull();
  });

  test("is still resumable exactly at the maximum age", () => {
    expect(autoResumeReadyAtMs(stopped(0), AT_LIMIT)).toBe(NOW.getTime());
  });

  test("is null once the pause is older than the maximum age", () => {
    expect(autoResumeReadyAtMs(stopped(0), PAST_LIMIT)).toBeNull();
  });

  test("is null for a pause by the user", () => {
    expect(autoResumeReadyAtMs(pausedRun("run-p", "item-p"), NOW)).toBeNull();
  });

  test("does not apply the maximum age to a usage-limit pause", () => {
    expect(autoResumeReadyAtMs(limited(LATER), PAST_LIMIT)).toBe(
      LATER.getTime(),
    );
  });
});

describe("stopResumeOf", () => {
  test("will resume while the allowance is left and auto run is on", () => {
    expect(stopResumeOf(stopped(0), true, NOW)).toBe("will_resume");
  });

  test("is none while auto run is off", () => {
    expect(stopResumeOf(stopped(0), false, NOW)).toBe("none");
  });

  test("is none while auto run is off even if the allowance is used up", () => {
    expect(stopResumeOf(stopped(MAX_AUTO_RESUMES_AFTER_STOP), false, NOW)).toBe(
      "none",
    );
  });

  test("gave up once the allowance is used up", () => {
    expect(stopResumeOf(stopped(MAX_AUTO_RESUMES_AFTER_STOP), true, NOW)).toBe(
      "gave_up",
    );
  });

  test("gave up once the pause is older than the maximum age", () => {
    expect(stopResumeOf(stopped(0), true, PAST_LIMIT)).toBe("gave_up");
  });

  test("gave up when the pause time is unknown", () => {
    expect(stopResumeOf({ ...stopped(0), pausedAt: null }, true, NOW)).toBe(
      "gave_up",
    );
  });

  test("is none once the user asked to resume, since the user resumes it", () => {
    expect(
      stopResumeOf({ ...stopped(0), resumeRequestedAt: NOW }, true, NOW),
    ).toBe("none");
  });

  test("is none for a usage-limit pause", () => {
    expect(stopResumeOf(limited(LATER), true, NOW)).toBe("none");
  });

  test("is none for a pause by the user", () => {
    expect(stopResumeOf(pausedRun("run-p", "item-p"), true, NOW)).toBe("none");
  });
});

describe("createStopResumes", () => {
  const readWith = (
    autoRun: boolean,
    now: Date = NOW,
    blocked: readonly string[] = [],
  ) =>
    createStopResumes({
      runs: {
        listPaused: () => [
          stopped(0),
          {
            ...stopped(MAX_AUTO_RESUMES_AFTER_STOP),
            id: "run-spent",
            workItemId: "item-spent",
          },
          { ...pausedRun("run-user", "item-user") },
        ],
      },
      settings: { get: () => ({ ...DEFAULT_FACTORY_SETTINGS, autoRun }) },
      blocks: {
        reasonOf: (id) => (blocked.includes(id) ? "missing_config" : undefined),
      },
      clock: { now: () => now },
    })();

  test("tells which runs the factory resumes and which it gave up", () => {
    expect([...readWith(true)]).toEqual([
      ["run-s", "will_resume"],
      ["run-spent", "gave_up"],
    ]);
  });

  test("names none while auto run is off", () => {
    expect([...readWith(false)]).toEqual([]);
  });

  test("leaves out a run whose item carries a start block, which the factory waits on", () => {
    expect([...readWith(true, NOW, ["item-s"])]).toEqual([
      ["run-spent", "gave_up"],
    ]);
  });

  test("reads the clock when it is asked", () => {
    expect([...readWith(true, PAST_LIMIT)]).toEqual([
      ["run-s", "gave_up"],
      ["run-spent", "gave_up"],
    ]);
  });
});

describe("resumesByItself", () => {
  test("resumes a pause by a stopped factory while the allowance is left", () => {
    expect(resumesByItself(stopped(1), NOW)).toBe(true);
  });

  test("does not resume a pause by a stopped factory after the allowance", () => {
    expect(resumesByItself(stopped(MAX_AUTO_RESUMES_AFTER_STOP), NOW)).toBe(
      false,
    );
  });

  test("does not resume an old pause by a stopped factory", () => {
    expect(resumesByItself(stopped(0), PAST_LIMIT)).toBe(false);
  });

  test("resumes a usage-limit pause when the limit lifts", () => {
    expect(resumesByItself(limited(LATER), NOW)).toBe(true);
  });

  test("resumes a pause that the user asked to resume", () => {
    expect(
      resumesByItself(
        {
          ...pausedRun("run-r", "item-r"),
          resumeRequestedAt: NOW,
        },
        NOW,
      ),
    ).toBe(true);
  });

  test("does not resume a pause by the user that nobody asked to resume", () => {
    expect(resumesByItself(pausedRun("run-p", "item-p"), NOW)).toBe(false);
  });

  test("does not resume a pause that waits for a CI approval", () => {
    expect(
      resumesByItself(
        {
          ...pausedRun("run-c", "item-c"),
          pauseReason: "ci_files_changed",
        },
        NOW,
      ),
    ).toBe(false);
  });
});

describe("resumesByItself for the gate after the design", () => {
  test("does not resume a pause that waits for the approval of a design", () => {
    expect(
      resumesByItself(
        {
          ...pausedRun("run-d", "item-d"),
          pauseReason: "design_review",
        },
        NOW,
      ),
    ).toBe(false);
  });

  test("does not resume it when the usage limit lifts", () => {
    expect(
      resumesByItself(
        {
          ...limited(LATER),
          pauseReason: "design_review",
        },
        NOW,
      ),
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
