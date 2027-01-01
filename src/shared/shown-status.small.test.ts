import { describe, expect, test } from "bun:test";

import { PAUSE_REASONS } from "@/server/domain/run";
import { DECISION_PAUSE_TEXTS } from "@/shared/run-failure-text";
import { shownStatusOf } from "@/shared/shown-status";

describe("shownStatusOf", () => {
  test("shows exactly the pauses that wait for the person's decision as waiting to be confirmed", () => {
    const shown = PAUSE_REASONS.filter(
      (pauseReason) => shownStatusOf("paused", { pauseReason }) === "in_review",
    );

    expect(shown.toSorted()).toEqual(
      PAUSE_REASONS.filter((reason) =>
        Object.hasOwn(DECISION_PAUSE_TEXTS, reason),
      ).toSorted(),
    );
  });

  test.each([
    ["for another reason", { pauseReason: "user" }],
    ["without a reason", { pauseReason: null }],
    ["without a run", null],
    ["of an item whose run was not read", undefined],
  ])("keeps a pause %s", (_case, run) => {
    expect(shownStatusOf("paused", run)).toBe("paused");
  });

  test("keeps the status of an item that is not paused", () => {
    expect(shownStatusOf("running", { pauseReason: "design_review" })).toBe(
      "running",
    );
  });
});
