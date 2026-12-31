import { describe, expect, test } from "bun:test";

import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createRestoreWorkItem } from "@/server/application/restore-work-item";

const NOW = new Date("2026-12-21T09:00:00.000Z");

// タスクがあるかを決めた保存先で組み立て、渡された ID と時刻を記録する。
function setUp(found: boolean) {
  const ids: string[] = [];
  const times: Date[] = [];
  const repository: WorkItemRepository = {
    add: () => {},
    listUnfinished: () => [],
    listFinished: () => [],
    countFinished: () => new Map(),
    findById: () => undefined,
    findIdByNumber: () => undefined,
    update: () => {},
    markDeleted: () => false,
    restore: (id, restoredAt) => {
      ids.push(id);
      times.push(restoredAt);
      return found;
    },
    purgeDeletedBefore: () => 0,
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
  return {
    restoreWorkItem: createRestoreWorkItem({
      repository,
      clock: { now: () => NOW },
    }),
    ids,
    times,
  };
}

describe("createRestoreWorkItem", () => {
  test("returns ok after restoring the item", () => {
    const { restoreWorkItem } = setUp(true);

    expect(restoreWorkItem("item-a")).toEqual({ ok: true });
  });

  test("returns not_found when the item is gone", () => {
    const { restoreWorkItem } = setUp(false);

    expect(restoreWorkItem("item-a")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("restores the item with the id", () => {
    const { restoreWorkItem, ids } = setUp(true);

    restoreWorkItem("item-a");

    expect(ids).toEqual(["item-a"]);
  });

  test("restores the item at the time of the clock", () => {
    const { restoreWorkItem, times } = setUp(true);

    restoreWorkItem("item-a");

    expect(times).toEqual([NOW]);
  });
});
