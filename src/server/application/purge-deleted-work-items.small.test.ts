import { describe, expect, test } from "bun:test";

import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createPurgeDeletedWorkItems } from "@/server/application/purge-deleted-work-items";

const NOW = new Date("2026-12-02T09:00:00.000Z");

// 2件を消す保存先で組み立て、渡された境目と、片付けの予定の時刻を記録する。
function setUp() {
  const thresholds: number[] = [];
  const dueTimes: number[] = [];
  const repository: WorkItemRepository = {
    add: () => {},
    listUnfinished: () => [],
    listFinished: () => [],
    countFinished: () => new Map(),
    findById: () => undefined,
    findIdByNumber: () => undefined,
    update: () => {},
    markDeleted: () => false,
    restore: () => false,
    purgeDeletedBefore: (threshold, nowMs) => {
      thresholds.push(threshold);
      dueTimes.push(nowMs);
      return 2;
    },
    move: () => "moved",
    setStatus: () => false,
    finish: () => false,
    listStartCandidates: () => [],
    countByStatus: () => 0,
    countUnfinishedBySource: () => 0,
    markPatternJudged: () => false,
    clearPatternJudged: () => false,
    chooseRoutedPattern: () => false,
    startRevision: () => false,
    parkForInput: () => false,
    startContinuation: () => false,
    redoGate: () => false,
    redoMockup: () => false,
    approveSplit: () => false,
    lastStatusChange: () => undefined,
    countOpenPullRequests: () => 0,
    listDefects: () => [],
  };
  const purge = createPurgeDeletedWorkItems({
    repository,
    clock: { now: () => NOW },
  });
  return { purge, thresholds, dueTimes };
}

describe("createPurgeDeletedWorkItems", () => {
  test("purges the items deleted 30 days or more before now", () => {
    const { purge, thresholds } = setUp();

    purge();

    expect(thresholds).toEqual([
      new Date("2026-11-02T09:00:00.000Z").getTime(),
    ]);
  });

  test("schedules the cleanups of the purged runs at now", () => {
    const { purge, dueTimes } = setUp();

    purge();

    expect(dueTimes).toEqual([NOW.getTime()]);
  });

  test("returns the number of purged items", () => {
    const { purge } = setUp();

    expect(purge()).toBe(2);
  });
});
