import { describe, expect, test } from "bun:test";

import {
  type AwayStatusChange,
  limitedMsOf,
  progressOf,
  turnsDuringAway,
  workMsOf,
} from "@/server/domain/away";
import type { WorkItemStatus } from "@/server/domain/work-item";

const MINUTE = 60 * 1000;
const START = Date.parse("2026-12-20T00:00:00.000Z");
const END = START + 120 * MINUTE;

let nextId = 1;

// 離席の始めから、分だけ経った時刻の履歴の行。
function change(
  workItemId: string,
  from: WorkItemStatus,
  to: WorkItemStatus,
  minutes: number,
  reason = "start",
): AwayStatusChange {
  return {
    id: nextId++,
    workItemId,
    from,
    to,
    changedAt: new Date(START + minutes * MINUTE),
    reason,
  };
}

describe("workMsOf", () => {
  test("adds the time between entering and leaving running", () => {
    const changes = [
      change("a", "todo", "running", 10),
      change("a", "running", "in_review", 40),
    ];

    expect(workMsOf(changes, new Set(), START, END)).toBe(30 * MINUTE);
  });

  test("counts from the start of the away for an item that was already running", () => {
    const changes = [change("a", "running", "done", 25)];

    expect(workMsOf(changes, new Set(), START, END)).toBe(25 * MINUTE);
  });

  test("counts until the end of the away for an item that is still running", () => {
    const changes = [change("a", "todo", "running", 100)];

    expect(workMsOf(changes, new Set(["a"]), START, END)).toBe(20 * MINUTE);
  });

  test("counts the whole away for an item that ran through it without a change", () => {
    expect(workMsOf([], new Set(["a"]), START, END)).toBe(120 * MINUTE);
  });

  test("counts the time of items that ran at the same time once", () => {
    const changes = [
      change("a", "todo", "running", 10),
      change("b", "todo", "running", 20),
      change("a", "running", "done", 30),
      change("b", "running", "done", 40),
    ];

    expect(workMsOf(changes, new Set(), START, END)).toBe(30 * MINUTE);
  });

  test("adds the time of items that ran one after the other", () => {
    const changes = [
      change("a", "todo", "running", 10),
      change("a", "running", "done", 20),
      change("b", "todo", "running", 30),
      change("b", "running", "done", 50),
    ];

    expect(workMsOf(changes, new Set(), START, END)).toBe(30 * MINUTE);
  });

  test("counts an item that ran inside the time of another once", () => {
    const changes = [
      change("a", "todo", "running", 10),
      change("b", "todo", "running", 20),
      change("b", "running", "done", 30),
      change("a", "running", "done", 100),
    ];

    expect(workMsOf(changes, new Set(), START, END)).toBe(90 * MINUTE);
  });

  test("counts an item that ran the whole away once with the others", () => {
    const changes = [
      change("a", "todo", "running", 10),
      change("a", "running", "done", 20),
    ];

    expect(workMsOf(changes, new Set(["b"]), START, END)).toBe(120 * MINUTE);
  });

  test("cuts a time outside the away", () => {
    const changes = [
      change("a", "running", "paused", -30),
      change("a", "paused", "running", 10),
      change("a", "running", "done", 500),
    ];

    expect(workMsOf(changes, new Set(), START, END)).toBe(110 * MINUTE);
  });

  test("keeps counting through a row that stays running", () => {
    const changes = [change("a", "running", "running", 10)];

    expect(workMsOf(changes, new Set(), START, END)).toBe(120 * MINUTE);
  });

  test("counts nothing for an item that never ran", () => {
    const changes = [change("a", "todo", "canceled", 10, "cancel")];

    expect(workMsOf(changes, new Set(), START, END)).toBe(0);
  });

  test("counts a run that restarts after leaving running", () => {
    const changes = [
      change("a", "todo", "running", 0),
      change("a", "running", "in_review", 10),
      change("a", "in_review", "running", 20),
      change("a", "running", "in_review", 35),
    ];

    expect(workMsOf(changes, new Set(), START, END)).toBe(25 * MINUTE);
  });
});

describe("limitedMsOf", () => {
  test("counts from the pause for the usage limit until the item runs again", () => {
    const changes = [
      change("a", "running", "paused", 10, "usage_limit"),
      change("a", "paused", "running", 50, "usage_limit_reset"),
    ];

    expect(limitedMsOf(changes, [], START, END)).toBe(40 * MINUTE);
  });

  test("stops counting when the auto-run is turned off", () => {
    const changes = [change("a", "running", "paused", 10, "usage_limit")];

    expect(limitedMsOf(changes, [START + 30 * MINUTE], START, END)).toBe(
      20 * MINUTE,
    );
  });

  test("stops counting when the away ends", () => {
    const changes = [change("a", "running", "paused", 90, "usage_limit")];

    expect(limitedMsOf(changes, [], START, END)).toBe(30 * MINUTE);
  });

  test("counts overlapping pauses once", () => {
    const changes = [
      change("a", "running", "paused", 10, "usage_limit"),
      change("b", "running", "paused", 20, "usage_limit"),
      change("a", "paused", "running", 50, "usage_limit_reset"),
      change("b", "paused", "running", 60, "usage_limit_reset"),
    ];

    expect(limitedMsOf(changes, [], START, END)).toBe(50 * MINUTE);
  });

  test("stops counting when the item leaves the pause another way", () => {
    const changes = [
      change("a", "running", "paused", 10, "usage_limit"),
      change("a", "paused", "canceled", 20, "cancel"),
    ];

    expect(limitedMsOf(changes, [], START, END)).toBe(10 * MINUTE);
  });

  test("counts a pause inside another pause once", () => {
    const changes = [
      change("a", "running", "paused", 10, "usage_limit"),
      change("b", "running", "paused", 20, "usage_limit"),
      change("b", "paused", "running", 50, "usage_limit_reset"),
      change("a", "paused", "running", 100, "usage_limit_reset"),
    ];

    expect(limitedMsOf(changes, [], START, END)).toBe(90 * MINUTE);
  });

  test("ignores a pause that the usage limit did not cause", () => {
    const changes = [change("a", "running", "paused", 10, "pause")];

    expect(limitedMsOf(changes, [], START, END)).toBe(0);
  });

  test("ignores an auto-run that was turned off before the pause", () => {
    const changes = [change("a", "running", "paused", 10, "usage_limit")];

    expect(limitedMsOf(changes, [START + 5 * MINUTE], START, END)).toBe(
      110 * MINUTE,
    );
  });
});

describe("progressOf", () => {
  test("lists the items that finished, newest first", () => {
    const changes = [
      change("a", "running", "done", 10),
      change("b", "running", "done", 30),
    ];

    expect(progressOf(changes).map((row) => row.workItemId)).toEqual([
      "b",
      "a",
    ]);
  });

  test("lists an item that waits for the CI after the merge", () => {
    const changes = [change("a", "in_review", "merge_checking", 10)];

    expect(progressOf(changes)).toEqual([
      {
        workItemId: "a",
        status: "merge_checking",
        at: new Date(START + 10 * MINUTE),
      },
    ]);
  });

  test("keeps the last row of an item", () => {
    const changes = [
      change("a", "in_review", "merge_checking", 10),
      change("a", "merge_checking", "done", 40),
    ];

    expect(progressOf(changes).map((row) => row.status)).toEqual(["done"]);
  });

  test("ignores a change to any other status", () => {
    const changes = [change("a", "todo", "running", 10)];

    expect(progressOf(changes)).toEqual([]);
  });
});

describe("turnsDuringAway", () => {
  test("lists an item that was not a turn at the start", () => {
    const changes = [change("a", "running", "failed", 30)];

    expect(
      turnsDuringAway({
        current: [{ workItemId: "a", status: "failed" }],
        turnsAtStart: new Set(),
        changes,
      }),
    ).toEqual([
      { workItemId: "a", status: "failed", at: new Date(START + 30 * MINUTE) },
    ]);
  });

  test("leaves out an item that was a turn at the start and did not move", () => {
    expect(
      turnsDuringAway({
        current: [{ workItemId: "a", status: "failed" }],
        turnsAtStart: new Set(["a"]),
        changes: [],
      }),
    ).toEqual([]);
  });

  test("lists an item that was a turn at the start and moved after", () => {
    const changes = [
      change("a", "failed", "todo", 10, "retry"),
      change("a", "running", "failed", 50),
    ];

    expect(
      turnsDuringAway({
        current: [{ workItemId: "a", status: "failed" }],
        turnsAtStart: new Set(["a"]),
        changes,
      }),
    ).toEqual([
      { workItemId: "a", status: "failed", at: new Date(START + 50 * MINUTE) },
    ]);
  });

  test("gives no time to a turn without a change", () => {
    expect(
      turnsDuringAway({
        current: [{ workItemId: "a", status: "merge_checking" }],
        turnsAtStart: new Set(),
        changes: [],
      }),
    ).toEqual([{ workItemId: "a", status: "merge_checking", at: null }]);
  });

  test("falls back to the last change when none moves into the current status", () => {
    const changes = [change("a", "todo", "running", 5)];

    expect(
      turnsDuringAway({
        current: [{ workItemId: "a", status: "merge_checking" }],
        turnsAtStart: new Set(),
        changes,
      })[0]?.at,
    ).toEqual(new Date(START + 5 * MINUTE));
  });

  test("keeps what it was given beside the time", () => {
    const result = turnsDuringAway({
      current: [{ workItemId: "a", status: "failed", extra: 1 }],
      turnsAtStart: new Set(),
      changes: [],
    });

    expect(result[0]?.extra).toBe(1);
  });

  test("does not count a change that kept the status as a move", () => {
    const changes = [change("a", "paused", "paused", 10, "push_approved")];

    expect(
      turnsDuringAway({
        current: [{ workItemId: "a", status: "paused" }],
        turnsAtStart: new Set(["a"]),
        changes,
      }),
    ).toEqual([]);
  });

  test("takes the time of the last change into the current status", () => {
    const changes = [
      change("a", "todo", "running", 5),
      change("a", "running", "in_review", 20),
      change("a", "in_review", "running", 30),
      change("a", "running", "in_review", 45),
    ];

    expect(
      turnsDuringAway({
        current: [{ workItemId: "a", status: "in_review" }],
        turnsAtStart: new Set(["a"]),
        changes,
      })[0]?.at,
    ).toEqual(new Date(START + 45 * MINUTE));
  });
});
