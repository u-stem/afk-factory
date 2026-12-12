import { describe, expect, test } from "bun:test";

import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import {
  type CauseCandidate,
  causeCandidates,
  type CauseChoice,
  causeIdToSend,
  causeSearchText,
  initialCauseRow,
  matchesCauseSearch,
  sameCause,
  showsCauseField,
  toCauseChoice,
} from "@/client/features/work-items/lib/work-item-cause";

const CAUSE: CauseChoice = { id: "item-16", number: 16, title: "ログイン" };

function item(overrides: Partial<WorkItemSummary>): WorkItemSummary {
  return {
    id: "item-1",
    number: 1,
    kind: "feature",
    title: "Title",
    source: "ui",
    status: "done",
    productId: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    finishedAt: null,
    run: null,
    repository: null,
    startBlocker: null,
    changeRequestQueued: false,
    pullRequestConflicting: false,
    inputState: null,
    ...overrides,
  };
}

function numbers(candidates: readonly CauseCandidate[]): number[] {
  return candidates.map((candidate) => candidate.number);
}

describe("showsCauseField", () => {
  test.each([
    ["bug", true],
    ["feature", false],
    ["chore", false],
    ["investigation", false],
    ["setup", false],
    ["review", false],
  ] as const)("tells whether %s shows the field", (kind, expected) => {
    expect(showsCauseField(kind)).toBe(expected);
  });
});

describe("causeIdToSend", () => {
  test("sends the id of the cause of a bug", () => {
    expect(causeIdToSend("bug", CAUSE)).toBe("item-16");
  });

  test("sends null for a bug without a cause", () => {
    expect(causeIdToSend("bug", null)).toBeNull();
  });

  test("sends null for another kind even when a cause is kept", () => {
    expect(causeIdToSend("feature", CAUSE)).toBeNull();
  });
});

describe("sameCause", () => {
  test("is true for two empty choices", () => {
    expect(sameCause(null, null)).toBe(true);
  });

  test("compares by the id, not by the title", () => {
    expect(sameCause(CAUSE, { ...CAUSE, title: "Renamed" })).toBe(true);
  });

  test("is false for different items", () => {
    expect(sameCause(CAUSE, { ...CAUSE, id: "item-17" })).toBe(false);
  });

  test("is false for a choice and no choice", () => {
    expect(sameCause(CAUSE, null)).toBe(false);
  });
});

describe("toCauseChoice", () => {
  test("keeps the id, the number and the title, and drops the status", () => {
    const link = { ...CAUSE, status: "done" };

    expect(toCauseChoice(link)).toEqual(CAUSE);
  });

  test("is null when the item has no cause", () => {
    expect(toCauseChoice(null)).toBeNull();
  });
});

describe("causeCandidates", () => {
  test("puts the finished items first, in the order that they were read", () => {
    const finished = [
      item({ id: "a", number: 5, status: "done" }),
      item({ id: "b", number: 3, status: "done" }),
    ];
    const unfinished = [item({ id: "c", number: 9, status: "in_review" })];

    expect(numbers(causeCandidates(unfinished, finished, undefined))).toEqual([
      5, 3, 9,
    ]);
  });

  test("puts the unfinished items by number, the newest first", () => {
    const unfinished = [
      item({ id: "a", number: 2, status: "todo" }),
      item({ id: "b", number: 8, status: "running" }),
    ];

    expect(numbers(causeCandidates(unfinished, [], undefined))).toEqual([8, 2]);
  });

  test("puts the canceled items last", () => {
    const finished = [
      item({ id: "a", number: 7, status: "canceled" }),
      item({ id: "b", number: 6, status: "done" }),
    ];
    const unfinished = [item({ id: "c", number: 1, status: "todo" })];

    expect(numbers(causeCandidates(unfinished, finished, undefined))).toEqual([
      6, 1, 7,
    ]);
  });

  test.each(["setup", "investigation", "review"] as const)(
    "leaves out an item of the %s kind",
    (kind) => {
      expect(causeCandidates([], [item({ id: "a", kind })], undefined)).toEqual(
        [],
      );
    },
  );

  test.each(["feature", "bug", "chore"] as const)(
    "keeps an item of the %s kind",
    (kind) => {
      expect(
        causeCandidates([], [item({ id: "a", kind })], undefined),
      ).toHaveLength(1);
    },
  );

  test("leaves out the item that is being edited", () => {
    const finished = [item({ id: "self", number: 4 })];

    expect(causeCandidates([], finished, "self")).toEqual([]);
  });

  test("keeps the number, the title and the status of an item", () => {
    expect(
      causeCandidates(
        [],
        [item({ id: "a", number: 12, title: "Search", status: "done" })],
        undefined,
      ),
    ).toEqual([{ id: "a", number: 12, title: "Search", status: "done" }]);
  });
});

describe("matchesCauseSearch", () => {
  const TEXT = causeSearchText({
    id: "a",
    number: 16,
    title: "Login Error",
    status: "done",
  });

  test("writes the number, the title and the status", () => {
    expect(TEXT).toBe("#16 Login Error 完了");
  });

  test.each([
    ["the number", "16"],
    ["the number with the hash", "#16"],
    ["the title in another case", "login"],
    ["the status", "完了"],
    ["every word", "login error"],
    ["every word in another order", "error 16"],
    ["an empty search", ""],
    ["a search of spaces", "   "],
  ])("matches %s", (_case, search) => {
    expect(matchesCauseSearch(TEXT, search)).toBe(1);
  });

  test.each([
    ["another number", "17"],
    ["a word that is not there", "login crash"],
  ])("does not match %s", (_case, search) => {
    expect(matchesCauseSearch(TEXT, search)).toBe(0);
  });
});

describe("initialCauseRow", () => {
  const FIRST: CauseCandidate = {
    id: "a",
    number: 5,
    title: "First",
    status: "done",
  };
  const SECOND: CauseCandidate = {
    id: "b",
    number: 3,
    title: "Second",
    status: "done",
  };

  test("selects the row of the item that is chosen", () => {
    expect(initialCauseRow([FIRST, SECOND], SECOND, "none")).toBe(
      causeSearchText(SECOND),
    );
  });

  test("selects the first candidate when nothing is chosen", () => {
    expect(initialCauseRow([FIRST, SECOND], null, "none")).toBe(
      causeSearchText(FIRST),
    );
  });

  test("selects the first candidate when the chosen item is not in the list", () => {
    expect(
      initialCauseRow([FIRST], { id: "gone", number: 9, title: "x" }, "none"),
    ).toBe(causeSearchText(FIRST));
  });

  test("selects the row for no cause when there is no candidate", () => {
    expect(initialCauseRow([], null, "none")).toBe("none");
  });
});
