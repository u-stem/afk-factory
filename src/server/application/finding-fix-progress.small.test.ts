import { describe, expect, test } from "bun:test";

import {
  createFindingFixProgress,
  type FindingFixProgress,
} from "@/server/application/finding-fix-progress";
import type { FindingEntryRecord } from "@/server/application/ports/finding-fix-store";
import type { FixRereviewState } from "@/server/application/ports/fix-rereview-store";
import type { HandoffRecord } from "@/server/application/ports/review-handoff-store";
import type {
  ChangeRequest,
  ChangeRequestEntryKind,
} from "@/server/domain/change-request";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { FindingEntryFacts } from "@/server/domain/finding-fix-status";

const AT = new Date("2026-12-12T09:00:00.000Z");
const REVIEW_RUN = "run-review";

function facts(overrides: Partial<FindingEntryFacts> = {}): FindingEntryFacts {
  return {
    requestId: "request-1",
    requestedAt: AT,
    request: "queued",
    fixRun: null,
    reply: null,
    ...overrides,
  };
}

function record(
  findingIndex: number,
  overrides: Partial<FindingEntryFacts> = {},
): FindingEntryRecord {
  return {
    reviewRunId: REVIEW_RUN,
    findingIndex,
    workItemId: "origin",
    facts: facts(overrides),
  };
}

function queuedRequest(kind: ChangeRequestEntryKind): ChangeRequest {
  return {
    id: "request-1",
    workItemId: "origin",
    originRunId: "run-origin",
    entries: [{ id: "entry-1", kind, body: "Body", github: null, reply: null }],
    requestedAt: AT,
    runId: null,
    withdrawnAt: null,
  };
}

function progress(
  options: {
    readonly records?: readonly FindingEntryRecord[];
    readonly handoff?: HandoffRecord["outcome"] | null;
    readonly rereview?: FixRereviewState;
    readonly settings?: Partial<FactorySettings>;
    readonly queued?: ChangeRequest;
    readonly labelPresent?: boolean;
    readonly idle?: "auto_run_off" | "usage_limited" | undefined;
  } = {},
): FindingFixProgress {
  const handoff =
    options.handoff === undefined ? "handed_off" : options.handoff;
  return createFindingFixProgress({
    entries: { listByReviewRun: () => options.records ?? [] },
    handoffs: {
      findByRunId: () =>
        handoff === null
          ? undefined
          : { outcome: handoff, findingCount: 2, decidedAt: AT },
    },
    fixRereviews: {
      listByWorkItem: () =>
        new Map(
          options.rereview === undefined
            ? []
            : [[REVIEW_RUN, options.rereview] as const],
        ),
    },
    changeRequests: { findQueued: () => options.queued },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: true,
        ...options.settings,
      }),
    },
    findingHolds: {
      labelOf: () => (options.labelPresent === false ? "gone" : "present"),
    },
    automatedIdle: () => options.idle,
  });
}

const REVIEW = { id: "review", status: "reported", runId: REVIEW_RUN } as const;

describe("findingsOf", () => {
  test("returns nothing for a review that was not handed off", () => {
    expect(progress().findingsOf(REVIEW_RUN)).toEqual([]);
  });

  test("returns the status of each finding in order of the finding", () => {
    const records = [
      record(1, {
        request: "started",
        fixRun: { result: "failed", pushed: false },
      }),
      record(0),
    ];

    expect(progress({ records }).findingsOf(REVIEW_RUN)).toEqual([
      { index: 0, status: "fixing", reason: null },
      { index: 1, status: "failed", reason: null },
    ]);
  });

  test("carries the reason of a declined finding", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "succeeded", pushed: false },
        reply: { kind: "decline", body: "Not needed." },
      }),
    ];

    expect(progress({ records }).findingsOf(REVIEW_RUN)).toEqual([
      { index: 0, status: "declined", reason: "Not needed." },
    ]);
  });

  test("leaves out a finding that has nothing to say", () => {
    const records = [record(0, { request: "withdrawn" })];

    expect(progress({ records }).findingsOf(REVIEW_RUN)).toEqual([]);
  });

  test("reads the newest entry of a finding that was carried over", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "failed", pushed: false },
      }),
      record(0, {
        requestId: "request-2",
        requestedAt: new Date(AT.getTime() + 1),
      }),
    ];

    expect(progress({ records }).findingsOf(REVIEW_RUN)).toEqual([
      { index: 0, status: "fixing", reason: null },
    ]);
  });
});

describe("waitOf", () => {
  test("does not wait when the review is not waiting for the person", () => {
    const wait = progress({ records: [record(0)] }).waitOf({
      ...REVIEW,
      status: "todo",
    });

    expect(wait).toBeNull();
  });

  test("does not wait for a review that has no run", () => {
    const wait = progress({ records: [record(0)] }).waitOf({
      ...REVIEW,
      runId: null,
    });

    expect(wait).toBeNull();
  });

  test("does not wait when the findings were not handed off", () => {
    const wait = progress({ records: [record(0)], handoff: null }).waitOf(
      REVIEW,
    );

    expect(wait).toBeNull();
  });

  test("does not wait when the hand-off was refused", () => {
    const wait = progress({
      records: [record(0)],
      handoff: "limit_reached",
    }).waitOf(REVIEW);

    expect(wait).toBeNull();
  });

  test("waits for a queued request that will start", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
    }).waitOf(REVIEW);

    expect(wait).toBe("fix_queued");
  });

  test("waits for a queued request when the queue cannot be read", () => {
    const wait = progress({ records: [record(0)] }).waitOf(REVIEW);

    expect(wait).toBe("fix_queued");
  });

  test("waits for a fix run that is running", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "running", pushed: false },
      }),
    ];

    expect(progress({ records }).waitOf(REVIEW)).toBe("fix_running");
  });

  test("does not wait for a request that the setting holds back", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
      settings: { reviewFindingFix: false },
    }).waitOf(REVIEW);

    expect(wait).toBeNull();
  });

  test("does not wait for a request whose label is gone", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
      labelPresent: false,
    }).waitOf(REVIEW);

    expect(wait).toBeNull();
  });

  test("does not wait for a finding-only request while auto run is off", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
      idle: "auto_run_off",
    }).waitOf(REVIEW);

    expect(wait).toBeNull();
  });

  test("waits for a request that a person asked for even when auto run is off", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("screen"),
      idle: "auto_run_off",
    }).waitOf(REVIEW);

    expect(wait).toBe("fix_queued");
  });

  test("waits for a queued request while the usage limit holds the start", () => {
    const wait = progress({
      records: [record(0)],
      queued: queuedRequest("review_finding"),
      idle: "usage_limited",
    }).waitOf(REVIEW);

    expect(wait).toBe("fix_queued");
  });

  test("waits for the re-review after the fix was pushed", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "succeeded", pushed: true },
        reply: { kind: "fix", body: "Fixed." },
      }),
    ];

    expect(
      progress({ records, rereview: { kind: "pending" } }).waitOf(REVIEW),
    ).toBe("rereview_pending");
  });

  test("does not wait for the re-review that was decided", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "succeeded", pushed: true },
        reply: { kind: "fix", body: "Fixed." },
      }),
    ];

    expect(
      progress({
        records,
        rereview: { kind: "decided", outcome: "head_moved" },
      }).waitOf(REVIEW),
    ).toBeNull();
  });

  test("does not wait for the re-review when the setting is off", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "succeeded", pushed: true },
        reply: { kind: "fix", body: "Fixed." },
      }),
    ];

    expect(
      progress({
        records,
        rereview: { kind: "pending" },
        settings: { reviewFindingFix: false },
      }).waitOf(REVIEW),
    ).toBeNull();
  });

  test("does not wait for the re-review when the review is off", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "succeeded", pushed: true },
        reply: { kind: "fix", body: "Fixed." },
      }),
    ];

    expect(
      progress({
        records,
        rereview: { kind: "pending" },
        settings: { pullRequestReview: false },
      }).waitOf(REVIEW),
    ).toBeNull();
  });

  test("does not wait once every finding failed", () => {
    const records = [
      record(0, {
        request: "started",
        fixRun: { result: "failed", pushed: false },
      }),
    ];

    expect(progress({ records }).waitOf(REVIEW)).toBeNull();
  });
});
