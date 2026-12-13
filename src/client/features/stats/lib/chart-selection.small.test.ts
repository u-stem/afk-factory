import { describe, expect, test } from "bun:test";

import {
  reduceSelection,
  selectedIndexOf,
  selectionAfterKey,
} from "@/client/features/stats/lib/chart-selection";

// 押したキーを作る。修飾キーは、指定したものだけを押している。
function press(
  key: string,
  held: {
    altKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
  } = {},
) {
  return {
    key,
    altKey: held.altKey ?? false,
    ctrlKey: held.ctrlKey ?? false,
    metaKey: held.metaKey ?? false,
    shiftKey: held.shiftKey ?? false,
  };
}

describe("selectionAfterKey", () => {
  test("starts from the first bucket with the right arrow when nothing is selected", () => {
    expect(selectionAfterKey(undefined, press("ArrowRight"), 5)).toEqual({
      handled: true,
      selected: 0,
    });
  });

  test("starts from the last bucket with the left arrow when nothing is selected", () => {
    expect(selectionAfterKey(undefined, press("ArrowLeft"), 5)).toEqual({
      handled: true,
      selected: 4,
    });
  });

  test("moves to the next bucket with the right arrow", () => {
    expect(selectionAfterKey(1, press("ArrowRight"), 5).selected).toBe(2);
  });

  test("moves to the previous bucket with the left arrow", () => {
    expect(selectionAfterKey(3, press("ArrowLeft"), 5).selected).toBe(2);
  });

  test("stays at the last bucket at the right end", () => {
    expect(selectionAfterKey(4, press("ArrowRight"), 5).selected).toBe(4);
  });

  test("stays at the first bucket at the left end", () => {
    expect(selectionAfterKey(0, press("ArrowLeft"), 5).selected).toBe(0);
  });

  test("jumps to the first bucket with Home", () => {
    expect(selectionAfterKey(3, press("Home"), 5).selected).toBe(0);
  });

  test("jumps to the last bucket with End", () => {
    expect(selectionAfterKey(1, press("End"), 5).selected).toBe(4);
  });

  test("clears the selection with Escape", () => {
    expect(selectionAfterKey(3, press("Escape"), 5)).toEqual({
      handled: true,
      selected: undefined,
    });
  });

  test("leaves Escape unhandled when nothing is selected", () => {
    expect(selectionAfterKey(undefined, press("Escape"), 5).handled).toBe(
      false,
    );
  });

  test("leaves other keys unhandled", () => {
    expect(selectionAfterKey(2, press("Tab"), 5)).toEqual({
      handled: false,
      selected: 2,
    });
  });

  test.each([
    ["Alt with the left arrow", press("ArrowLeft", { altKey: true })],
    ["Cmd with the left arrow", press("ArrowLeft", { metaKey: true })],
    ["Cmd with the right arrow", press("ArrowRight", { metaKey: true })],
    ["Ctrl with Home", press("Home", { ctrlKey: true })],
    ["Cmd with End", press("End", { metaKey: true })],
    ["Ctrl with Escape", press("Escape", { ctrlKey: true })],
  ])("leaves a key with a modifier to the browser (%s)", (_case, event) => {
    expect(selectionAfterKey(2, event, 5)).toEqual({
      handled: false,
      selected: 2,
    });
  });

  test("lets Shift pass with an arrow", () => {
    expect(
      selectionAfterKey(1, press("ArrowRight", { shiftKey: true }), 5).selected,
    ).toBe(2);
  });

  test("handles nothing when there are no buckets", () => {
    expect(selectionAfterKey(undefined, press("ArrowRight"), 0).handled).toBe(
      false,
    );
  });
});

const SINCES = ["2026-12-11", "2026-12-12", "2026-12-13"];

describe("selectedIndexOf", () => {
  test("finds the bucket by its first day", () => {
    expect(selectedIndexOf("2026-12-12", SINCES)).toBe(1);
  });

  test("returns undefined when nothing is selected", () => {
    expect(selectedIndexOf(undefined, SINCES)).toBeUndefined();
  });

  test("returns undefined when the bucket of that day is gone", () => {
    expect(selectedIndexOf("2026-12-10", SINCES)).toBeUndefined();
  });
});

describe("reduceSelection", () => {
  test("selects the bucket under the pointer", () => {
    expect(
      reduceSelection(undefined, { type: "point", since: "2026-12-12" }, SINCES)
        .selected,
    ).toBe("2026-12-12");
  });

  test("keeps the selection when the pointer is over no slot", () => {
    expect(
      reduceSelection("2026-12-12", { type: "point", since: undefined }, SINCES)
        .selected,
    ).toBe("2026-12-12");
  });

  test("ignores a slot whose day is not in the data", () => {
    expect(
      reduceSelection(undefined, { type: "point", since: "2026-11-01" }, SINCES)
        .selected,
    ).toBeUndefined();
  });

  test("clears the selection when the mouse leaves", () => {
    expect(
      reduceSelection(
        "2026-12-12",
        { type: "leave", pointerType: "mouse" },
        SINCES,
      ).selected,
    ).toBeUndefined();
  });

  test("keeps the selection when a finger leaves", () => {
    expect(
      reduceSelection(
        "2026-12-12",
        { type: "leave", pointerType: "touch" },
        SINCES,
      ).selected,
    ).toBe("2026-12-12");
  });

  test("clears the selection on blur", () => {
    expect(
      reduceSelection("2026-12-12", { type: "blur" }, SINCES).selected,
    ).toBeUndefined();
  });

  test("moves the selection with a key and reports it handled", () => {
    expect(
      reduceSelection(
        "2026-12-11",
        { type: "key", pressed: press("ArrowRight") },
        SINCES,
      ),
    ).toEqual({ selected: "2026-12-12", handled: true });
  });

  test("starts from the first bucket when the selected day is gone", () => {
    expect(
      reduceSelection(
        "2026-12-01",
        { type: "key", pressed: press("ArrowRight") },
        SINCES,
      ).selected,
    ).toBe("2026-12-11");
  });

  test("ignores a selected day that is gone when the pointer leaves", () => {
    expect(
      reduceSelection(
        "2026-12-01",
        { type: "leave", pointerType: "touch" },
        SINCES,
      ).selected,
    ).toBeUndefined();
  });

  test("passes a key with a modifier through without handling it", () => {
    expect(
      reduceSelection(
        "2026-12-12",
        { type: "key", pressed: press("ArrowLeft", { metaKey: true }) },
        SINCES,
      ),
    ).toEqual({ selected: "2026-12-12", handled: false });
  });

  test("clears the selection with Escape", () => {
    expect(
      reduceSelection(
        "2026-12-12",
        { type: "key", pressed: press("Escape") },
        SINCES,
      ),
    ).toEqual({ selected: undefined, handled: true });
  });
});
