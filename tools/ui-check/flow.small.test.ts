import { describe, expect, test } from "bun:test";

import { unmetExpectations } from "./flow";

const ITEM = {
  id: "s1",
  status: "running",
  startBlocker: null,
  pullRequestConflicting: false,
  run: { phase: "implementing", prNumber: null },
};

describe("unmetExpectations", () => {
  test("finds nothing when every item is as expected", () => {
    expect(
      unmetExpectations(
        [ITEM],
        [{ label: "S1", id: "s1", status: "running", phase: "implementing" }],
      ),
    ).toEqual([]);
  });

  test.each([
    ["status", { status: "failed" }, "S1: status is running, want failed"],
    [
      "phase",
      { status: "running", phase: "verifying" },
      "S1: phase is implementing, want verifying",
    ],
    [
      "start blocker",
      { status: "running", startBlocker: "missing_config" },
      "S1: start blocker is none, want missing_config",
    ],
    [
      "conflict mark",
      { status: "running", pullRequestConflicting: true },
      "S1: conflict mark is false, want true",
    ],
  ] as const)("says what differs (%s)", (_case, want, message) => {
    expect(
      unmetExpectations([ITEM], [{ label: "S1", id: "s1", ...want }]),
    ).toEqual([message]);
  });

  test("names the phase of an item without a run as none", () => {
    expect(
      unmetExpectations(
        [{ ...ITEM, run: null }],
        [{ label: "S1", id: "s1", status: "running", phase: "implementing" }],
      ),
    ).toEqual(["S1: phase is none, want implementing"]);
  });

  test("says when an item is missing from the list", () => {
    expect(
      unmetExpectations([], [{ label: "S1", id: "s1", status: "running" }]),
    ).toEqual(["S1: not in the list"]);
  });
});
