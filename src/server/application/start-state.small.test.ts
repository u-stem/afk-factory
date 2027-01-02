import { describe, expect, test } from "bun:test";

import {
  classifyIdleReason,
  createStartState,
  ghFailureIdleReason,
  startedSomething,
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

describe("classifyIdleReason", () => {
  test.each([
    "usage_limited",
    "usage_threshold",
    "review_backlog",
    "gh_timeout",
    "gh_network",
    "gh_rate_limited",
  ] as const)("resolves by itself (%s)", (reason) => {
    expect(classifyIdleReason(reason)).toEqual({ resolution: "itself" });
  });

  test.each([
    "not_logged_in",
    "login_expired",
    "codex_not_logged_in",
    "gh_not_logged_in",
    "leak_scanner_missing",
    "gh_missing",
    "gh_unexpected",
    "gh_token_rejected",
  ] as const)("needs a person at this Mac (%s)", (reason) => {
    expect(classifyIdleReason(reason)).toEqual({
      resolution: "person",
      reason,
    });
  });

  test.each(["held", "auto_run_off", "busy", "nothing_to_start"] as const)(
    "has nothing to resolve (%s)",
    (reason) => {
      expect(classifyIdleReason(reason)).toEqual({ resolution: "none" });
    },
  );
});

describe("startedSomething", () => {
  test("is true when the check started a work item", () => {
    expect(startedSomething({ started: "item-a" })).toBe(true);
  });

  test.each(["busy", "nothing_to_start", "held"] as const)(
    "is false when the check did not start (%s)",
    (idle) => {
      expect(startedSomething({ idle })).toBe(false);
    },
  );
});
