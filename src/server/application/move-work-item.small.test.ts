import { describe, expect, test } from "bun:test";

import { createMoveWorkItem } from "@/server/application/move-work-item";
import type {
  MoveResult,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";

// 並べ替えの結果を決めた保存先で組み立て、渡された引数を記録する。
function setUp(result: MoveResult) {
  const calls: [string, string | null][] = [];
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
    purgeDeletedBefore: () => 0,
    move: (id, afterId) => {
      calls.push([id, afterId]);
      return result;
    },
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
  return { moveWorkItem: createMoveWorkItem({ repository }), calls };
}

describe("createMoveWorkItem", () => {
  test("returns ok after moving the item", () => {
    const { moveWorkItem } = setUp("moved");

    expect(moveWorkItem("item-b", "item-a")).toEqual({ ok: true });
  });

  test.each(["not_found", "anchor_not_found"] as const)(
    "returns %s from the repository as the reason",
    (reason) => {
      const { moveWorkItem } = setUp(reason);

      expect(moveWorkItem("item-b", "item-a")).toEqual({ ok: false, reason });
    },
  );

  test("moves the item with the id and the anchor", () => {
    const { moveWorkItem, calls } = setUp("moved");

    moveWorkItem("item-b", null);

    expect(calls).toEqual([["item-b", null]]);
  });
});
