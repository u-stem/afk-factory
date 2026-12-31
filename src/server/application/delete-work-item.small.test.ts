import { describe, expect, test } from "bun:test";

import { createDeleteWorkItem } from "@/server/application/delete-work-item";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

const NOW = new Date("2026-12-02T09:00:00.000Z");

// 印を付けられるかを決めた保存先で組み立て、渡された引数を記録する。
function setUp(marks: boolean, judging = false) {
  const calls: { id: string; deletedAt: Date }[] = [];
  const repository: WorkItemRepository = {
    add: () => {},
    listUnfinished: () => [],
    listFinished: () => [],
    countFinished: () => new Map(),
    findById: () => undefined,
    findIdByNumber: () => undefined,
    update: () => {},
    markDeleted: (id, deletedAt) => {
      calls.push({ id, deletedAt });
      return marks;
    },
    restore: () => false,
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
  const deleteWorkItem = createDeleteWorkItem({
    repository,
    patternJudging: { isJudging: () => judging },
    clock: { now: () => NOW },
  });
  return { deleteWorkItem, calls };
}

describe("createDeleteWorkItem", () => {
  test("returns ok after marking the item", () => {
    const { deleteWorkItem } = setUp(true);

    expect(deleteWorkItem("item-a")).toEqual({ ok: true });
  });

  test("returns not_found when nothing was marked", () => {
    const { deleteWorkItem } = setUp(false);

    expect(deleteWorkItem("item-a")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  // 判断の途中のタスクを、続けて2回削除したとき。2回目は、もうタスクを読めない。
  test("returns not_found for an item that is being judged but already deleted", () => {
    const { deleteWorkItem } = setUp(false, true);

    expect(deleteWorkItem("item-a")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("marks the item with the time from the clock", () => {
    const { deleteWorkItem, calls } = setUp(true);

    deleteWorkItem("item-a");

    expect(calls).toEqual([{ id: "item-a", deletedAt: NOW }]);
  });
});
