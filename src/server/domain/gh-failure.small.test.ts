import { describe, expect, test } from "bun:test";

import {
  failsForAllRepositories,
  type GhFailure,
} from "@/server/domain/gh-failure";

describe("failsForAllRepositories", () => {
  test.each([
    "gh_missing",
    "gh_network",
    "gh_rate_limited",
    "gh_unauthenticated",
    "gh_token_rejected",
  ] satisfies GhFailure[])("is true for %s", (failure) => {
    expect(failsForAllRepositories(failure)).toBe(true);
  });

  test.each(["gh_timeout", "gh_unexpected"] satisfies GhFailure[])(
    "is false for %s",
    (failure) => {
      expect(failsForAllRepositories(failure)).toBe(false);
    },
  );
});
