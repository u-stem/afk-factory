import { describe, expect, test } from "bun:test";

import {
  computeFailureCounts,
  computeStopReasons,
  type FailureRecordInput,
  groupInternalErrors,
  INTERNAL_ERROR_ROWS,
  isStoppedRun,
  type StartedRun,
  STOPPED_ITEM_LIMIT,
} from "@/server/domain/metrics-failures";
import { stopReasonCounts } from "@/shared/metrics-failures.test-support";

function run(overrides: Partial<StartedRun> = {}): StartedRun {
  return {
    result: "succeeded",
    pausedByFactory: false,
    failureKind: null,
    awaitedInput: false,
    changeUnneeded: false,
    startedAt: new Date("2026-12-05T00:00:00.000Z"),
    workItem: null,
    ...overrides,
  };
}

describe("computeStopReasons", () => {
  test.each([
    [
      "a failure under its reason",
      run({ result: "failed", failureKind: "checks_failed" }),
      { checks_failed: 1 },
    ],
    [
      "a failure that was also paused only under its reason",
      run({
        result: "failed",
        failureKind: "no_commits",
        pausedByFactory: true,
      }),
      { no_commits: 1 },
    ],
    [
      "a run without commits that a human took as right apart",
      run({
        result: "failed",
        failureKind: "no_commits",
        changeUnneeded: true,
      }),
      { change_unneeded: 1 },
    ],
    [
      "a run that reached a limit under its reason, even when a human took it as right",
      run({
        result: "failed",
        failureKind: "budget_exceeded",
        changeUnneeded: true,
      }),
      { budget_exceeded: 1 },
    ],
    [
      "a failure without a reason as unrecorded",
      run({ result: "failed" }),
      { unrecorded: 1 },
    ],
    [
      "a pause without a failure apart",
      run({ pausedByFactory: true }),
      { paused_without_failure: 1 },
    ],
    [
      "a pause of a run that no longer failed apart, even with an old reason",
      run({ pausedByFactory: true, failureKind: "checks_failed" }),
      { paused_without_failure: 1 },
    ],
    ["no run that went well", run(), {}],
    ["no run that a human paused", run({ result: "paused" }), {}],
  ])("counts %s", (_case, one, expected) => {
    expect(computeStopReasons([one]).counts).toEqual(
      stopReasonCounts(expected),
    );
  });

  test("adds up to the number of runs that failed or stopped", () => {
    const runs = [
      run({ result: "failed", failureKind: "agent_error" }),
      run({ result: "failed", pausedByFactory: true }),
      run({ pausedByFactory: true }),
      run(),
    ];
    const sum = Object.values(computeStopReasons(runs).counts).reduce(
      (total, count) => total + count,
      0,
    );

    expect(sum).toBe(runs.filter(isStoppedRun).length);
  });

  const ITEM = { id: "item-1", number: 1, title: "First" };
  const OTHER = { id: "item-2", number: 2, title: "Second" };
  const day = (date: number) => new Date(Date.UTC(2026, 11, date));
  const failed = (
    workItem: StartedRun["workItem"],
    startedAt: Date,
    failureKind: StartedRun["failureKind"] = "setup_failed",
  ) => run({ result: "failed", failureKind, workItem, startedAt });

  test("gathers the runs of a work item that stopped for the same reason, the latest item first", () => {
    expect(
      computeStopReasons([
        failed(ITEM, day(1)),
        failed(OTHER, day(3)),
        failed(ITEM, day(2)),
        failed(ITEM, day(4), "checks_failed"),
      ]).items,
    ).toEqual([
      {
        reason: "checks_failed",
        ...ITEM,
        runs: 1,
        lastStartedAt: day(4).toISOString(),
      },
      {
        reason: "setup_failed",
        ...OTHER,
        runs: 1,
        lastStartedAt: day(3).toISOString(),
      },
      {
        reason: "setup_failed",
        ...ITEM,
        runs: 2,
        lastStartedAt: day(2).toISOString(),
      },
    ]);
  });

  test("leaves out the runs that went well and the ones without a work item to open", () => {
    expect(
      computeStopReasons([run({ workItem: ITEM }), failed(null, day(1))]).items,
    ).toEqual([]);
  });

  test("keeps only the latest work items of each reason", () => {
    const many = Array.from({ length: STOPPED_ITEM_LIMIT + 1 }, (_, index) =>
      failed({ id: `item-${index}`, number: index, title: "T" }, day(index)),
    );
    expect(
      computeStopReasons([
        ...many,
        failed(ITEM, day(0), "checks_failed"),
      ]).items.map(({ reason, number }) => `${reason} ${number}`),
    ).toEqual([
      ...Array.from(
        { length: STOPPED_ITEM_LIMIT },
        (_, index) => `setup_failed ${STOPPED_ITEM_LIMIT - index}`,
      ),
      `checks_failed ${ITEM.number}`,
    ]);
  });

  test("counts the runs that waited for input among the stopped ones only", () => {
    expect(
      computeStopReasons([
        run({ result: "failed", awaitedInput: true }),
        run({ result: "failed" }),
        run({ awaitedInput: true }),
      ]).awaitedInputCount,
    ).toBe(1);
  });
});

describe("computeFailureCounts", () => {
  const START = new Date("2026-12-10T00:00:00.000Z");
  const BEFORE = new Date("2026-12-05T00:00:00.000Z");
  const AFTER = new Date("2026-12-15T00:00:00.000Z");

  function counts(
    since: Date | null,
    until: Date | null,
    recordedSince: Date | null = START,
  ) {
    const input: FailureRecordInput = {
      period: { since, until },
      internalErrors: { recordedSince, count: 3 },
      unexpectedStops: { recordedSince, count: 4 },
    };
    return computeFailureCounts(input);
  }

  test.each([
    ["starts before the record", BEFORE, AFTER, "partial"],
    ["has no beginning", null, AFTER, "partial"],
    ["starts with the record", START, AFTER, "full"],
    ["starts after the record", AFTER, null, "full"],
  ] as const)(
    "gives the counts of a period that %s",
    (_case, since, until, recording) => {
      const at = START.toISOString();

      expect(counts(since, until)).toEqual({
        internalErrors: { count: 3, recording, since: at },
        unexpectedStops: { count: 4, recording, since: at },
      });
    },
  );

  test.each([
    ["ended before the record", new Date(START.getTime() - 1)],
    ["ended just when the record began", START],
  ])("gives no count, not zero, for a period that %s", (_case, until) => {
    expect(counts(BEFORE, until).internalErrors).toEqual({
      count: null,
      recording: "none",
      since: START.toISOString(),
    });
  });

  test("gives no count when nothing was ever recorded", () => {
    expect(counts(BEFORE, AFTER, null).unexpectedStops).toEqual({
      count: null,
      recording: "none",
      since: null,
    });
  });
});

describe("groupInternalErrors", () => {
  const groups = (length: number) =>
    Array.from({ length }, (_, index) => ({
      source: "github" as const,
      kind: `kind_${index}`,
      count: length - index,
    }));

  test("keeps every group up to the limit", () => {
    const counts = groups(INTERNAL_ERROR_ROWS);

    expect(groupInternalErrors(counts)).toEqual({ rows: counts, others: null });
  });

  test("folds the smaller groups over the limit into one", () => {
    const counts = groups(INTERNAL_ERROR_ROWS + 2);

    expect(groupInternalErrors(counts)).toEqual({
      rows: counts.slice(0, INTERNAL_ERROR_ROWS),
      others: { kinds: 2, count: 3 },
    });
  });
});
