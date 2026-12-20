import { describe, expect, test } from "bun:test";

import {
  emptySummaryTextOf,
  NOTHING_CHANGED_TEXT,
  NOTHING_FINISHED_TEXT,
  returnOutcomeOf,
} from "@/client/features/away/lib/away-return";

const LIST = "/auto";
const DETAIL = "/items/abc";

function summaryOf(
  counts: Partial<
    Record<"turns" | "progress" | "notices" | "transitions", number>
  >,
) {
  const rows = (count: number | undefined) =>
    Array.from({ length: count ?? 0 }, () => null);
  return {
    turns: rows(counts.turns),
    progress: rows(counts.progress),
    notices: rows(counts.notices),
    transitions: counts.transitions ?? 0,
  };
}

describe("returnOutcomeOf when nothing happened", () => {
  test("says nothing changed when no status moved", () => {
    expect(
      returnOutcomeOf({
        summary: summaryOf({}),
        awayId: "a",
        remembered: null,
        currentPath: LIST,
        busy: false,
      }),
    ).toEqual({ kind: "nothing", message: NOTHING_CHANGED_TEXT });
  });

  test("says no work finished when statuses moved but no section has a row", () => {
    expect(
      returnOutcomeOf({
        summary: summaryOf({ transitions: 3 }),
        awayId: "a",
        remembered: null,
        currentPath: LIST,
        busy: false,
      }),
    ).toEqual({ kind: "nothing", message: NOTHING_FINISHED_TEXT });
  });

  test("stays on the screen even when the tab remembered the same path", () => {
    expect(
      returnOutcomeOf({
        summary: summaryOf({}),
        awayId: "a",
        remembered: { id: "a", path: LIST },
        currentPath: LIST,
        busy: false,
      }).kind,
    ).toBe("nothing");
  });
});

describe("returnOutcomeOf when something happened", () => {
  const happened = summaryOf({ progress: 2, transitions: 2 });

  test("goes to the summary when the tab is where the veil appeared", () => {
    expect(
      returnOutcomeOf({
        summary: happened,
        awayId: "a",
        remembered: { id: "a", path: DETAIL },
        currentPath: DETAIL,
        busy: false,
      }),
    ).toEqual({ kind: "go" });
  });

  test("stays when the tab moved to another screen during the away", () => {
    expect(
      returnOutcomeOf({
        summary: happened,
        awayId: "a",
        remembered: { id: "a", path: LIST },
        currentPath: DETAIL,
        busy: false,
      }),
    ).toEqual({ kind: "stay" });
  });

  test("goes to the summary from a tab without a memory that is on a list", () => {
    expect(
      returnOutcomeOf({
        summary: happened,
        awayId: "a",
        remembered: null,
        currentPath: LIST,
        busy: false,
      }),
    ).toEqual({ kind: "go" });
  });

  test("stays in a tab without a memory that is not on a list", () => {
    expect(
      returnOutcomeOf({
        summary: happened,
        awayId: "a",
        remembered: null,
        currentPath: DETAIL,
        busy: false,
      }),
    ).toEqual({ kind: "stay" });
  });

  test("treats a memory of another away as no memory", () => {
    expect(
      returnOutcomeOf({
        summary: happened,
        awayId: "b",
        remembered: { id: "a", path: DETAIL },
        currentPath: DETAIL,
        busy: false,
      }),
    ).toEqual({ kind: "stay" });
  });

  test("goes to the summary when only a notice exists", () => {
    expect(
      returnOutcomeOf({
        summary: summaryOf({ notices: 1 }),
        awayId: "a",
        remembered: null,
        currentPath: LIST,
        busy: false,
      }),
    ).toEqual({ kind: "go" });
  });

  test("goes to the summary when only a turn exists", () => {
    expect(
      returnOutcomeOf({
        summary: summaryOf({ turns: 1 }),
        awayId: "a",
        remembered: null,
        currentPath: LIST,
        busy: false,
      }),
    ).toEqual({ kind: "go" });
  });
});

describe("returnOutcomeOf while the screen is busy", () => {
  const happened = summaryOf({ progress: 2, transitions: 2 });

  test("stays when a dialog or an unsaved input is under the veil, even where the tab began", () => {
    expect(
      returnOutcomeOf({
        summary: happened,
        awayId: "a",
        remembered: { id: "a", path: LIST },
        currentPath: LIST,
        busy: true,
      }),
    ).toEqual({ kind: "stay" });
  });

  test("stays in a tab without a memory that is on a list", () => {
    expect(
      returnOutcomeOf({
        summary: happened,
        awayId: "a",
        remembered: null,
        currentPath: LIST,
        busy: true,
      }),
    ).toEqual({ kind: "stay" });
  });

  test("still only says that nothing happened when the summary is empty", () => {
    expect(
      returnOutcomeOf({
        summary: summaryOf({}),
        awayId: "a",
        remembered: null,
        currentPath: LIST,
        busy: true,
      }),
    ).toEqual({ kind: "nothing", message: NOTHING_CHANGED_TEXT });
  });
});

describe("emptySummaryTextOf", () => {
  test("is null when a section has a row", () => {
    expect(emptySummaryTextOf(summaryOf({ notices: 1 }))).toBeNull();
  });

  test("says that nothing changed when no status moved", () => {
    expect(emptySummaryTextOf(summaryOf({}))).toBe(NOTHING_CHANGED_TEXT);
  });

  test("says that no work finished when statuses moved", () => {
    expect(emptySummaryTextOf(summaryOf({ transitions: 4 }))).toBe(
      NOTHING_FINISHED_TEXT,
    );
  });
});
