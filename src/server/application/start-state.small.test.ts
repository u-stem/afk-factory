import { describe, expect, test } from "bun:test";

import {
  createStartState,
  ghFailureIdleReason,
} from "@/server/application/start-state";

describe("createStartState", () => {
  test("has no idle reason before any check", () => {
    expect(createStartState().lastIdleReason()).toBeNull();
  });

  test("returns the reason of the last check that did not start", () => {
    const state = createStartState();

    state.record({ idle: "review_backlog" });

    expect(state.lastIdleReason()).toBe("review_backlog");
  });

  test("returns no reason when the last check started", () => {
    const state = createStartState();
    state.record({ idle: "busy" });

    state.record({ started: "item-1" });

    expect(state.lastIdleReason()).toBeNull();
  });

  test("keeps only the latest reason", () => {
    const state = createStartState();
    state.record({ idle: "busy" });

    state.record({ idle: "nothing_to_start" });

    expect(state.lastIdleReason()).toBe("nothing_to_start");
  });
});

describe("ghFailureIdleReason", () => {
  test.each([
    ["not logged in", "gh_unauthenticated", "gh_not_logged_in"],
    ["timeout", "gh_timeout", "gh_timeout"],
    ["token rejected", "gh_token_rejected", "gh_token_rejected"],
  ] as const)("names the idle reason (%s)", (_case, failure, reason) => {
    expect(ghFailureIdleReason(failure)).toBe(reason);
  });
});
