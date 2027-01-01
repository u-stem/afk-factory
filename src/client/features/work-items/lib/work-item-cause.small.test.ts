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
  withChosenCause,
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
    startAfter: null,
    changeRequestQueued: false,
    pullRequestConflicting: false,
    pullRequestCiFailed: false,
    issueChanged: false,
    postMergeProblem: null,
    childrenProgress: null,
    children: null,
    splitParent: false,
    inputState: null,
    briefKind: null,
    findingFixWait: null,
    continuationWait: null,
    findingFixOrigin: null,
    blockedBy: [],
    factoryWait: null,
    cautioned: false,
    turn: undefined,
    parent: undefined,
    origin: undefined,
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
    expect(TEXT).toBe("AFK-16 Login Error 完了");
  });

  test.each([
    ["the number", "16"],
    ["the number with the hash", "#16"],
    ["the hash before the number is written", "#"],
    ["the number as the screen shows it", "AFK-16"],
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

describe("withChosenCause", () => {
  const FIRST: CauseCandidate = {
    id: "a",
    number: 5,
    title: "First",
    status: "done",
  };
  const OLD: CauseChoice = { id: "old", number: 1, title: "Old" };

  test("adds the chosen item at the top when the list does not have it", () => {
    expect(withChosenCause([FIRST], OLD)).toEqual([OLD, FIRST]);
  });

  test("leaves the list as it is when it has the chosen item", () => {
    expect(withChosenCause([FIRST], FIRST)).toEqual([FIRST]);
  });

  test("leaves the list as it is when nothing is chosen", () => {
    expect(withChosenCause([FIRST], null)).toEqual([FIRST]);
  });

  test("gives the added row no status", () => {
    expect(withChosenCause([], OLD)[0]?.status).toBeUndefined();
  });
});

describe("causeSearchText for a row without status", () => {
  test("lists the number and the title only", () => {
    expect(causeSearchText({ id: "old", number: 1, title: "Old" })).toBe(
      "AFK-1 Old",
    );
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

  test("selects the row for no cause when nothing is chosen", () => {
    expect(initialCauseRow([FIRST, SECOND], null, "none")).toBe("none");
  });

  test("selects the added row when the chosen item is outside the list", () => {
    const old: CauseChoice = { id: "old", number: 1, title: "Old" };

    expect(initialCauseRow(withChosenCause([FIRST], old), old, "none")).toBe(
      causeSearchText(old),
    );
  });

  test("selects the row for no cause when the chosen item has no row", () => {
    expect(
      initialCauseRow([FIRST], { id: "gone", number: 9, title: "x" }, "none"),
    ).toBe("none");
  });
});
