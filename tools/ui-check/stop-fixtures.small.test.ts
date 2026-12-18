import { describe, expect, test } from "bun:test";

import {
  AWAITING_INPUT_COSTS,
  awaitingInputCheckOutput,
  awaitingInputFilesFor,
  awaitingInputTestOriginal,
  awaitingInputTestPaths,
  STOP_ITEMS,
} from "./stop-fixtures";

describe("awaitingInputFilesFor", () => {
  test("adds the rewritten tests, the new files and the check output", () => {
    expect(awaitingInputFilesFor(STOP_ITEMS.awaitingInput.title)).toHaveLength(
      39,
    );
  });

  test("adds nothing for another item", () => {
    expect(awaitingInputFilesFor(STOP_ITEMS.closingStop.title)).toEqual([]);
  });

  test("adds nothing when the title is unknown", () => {
    expect(awaitingInputFilesFor(null)).toEqual([]);
  });

  test("rewrites a line of every test that the origin already has", () => {
    const [first] = awaitingInputFilesFor(STOP_ITEMS.awaitingInput.title);
    const [path] = awaitingInputTestPaths();
    expect(first?.text).not.toBe(awaitingInputTestOriginal(path ?? ""));
  });
});

describe("awaitingInputCheckOutput", () => {
  test("is cut in the middle of a line by the tail the factory keeps", () => {
    const output = awaitingInputCheckOutput();
    expect(output.slice(-4000).startsWith("src/")).toBe(false);
  });
});

describe("AWAITING_INPUT_COSTS", () => {
  test("stays under the budget of a run after two fixes", () => {
    expect(
      AWAITING_INPUT_COSTS.implement + AWAITING_INPUT_COSTS.fix * 2,
    ).toBeLessThan(10);
  });
});
