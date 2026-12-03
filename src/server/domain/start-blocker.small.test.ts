import { expect, test } from "bun:test";

import { startBlocker } from "@/server/domain/start-blocker";

test.each([
  ["running", ["a/b"], "a/b", false, null],
  ["todo", undefined, null, false, "no_product"],
  ["todo", [], null, false, "no_repository"],
  ["todo", ["a/b", "a/c"], null, false, "repository_not_chosen"],
  ["todo", ["a/b"], "a/b", true, "missing_config"],
  ["todo", ["a/b"], "a/b", false, null],
] as const)(
  "status %s with repositories %p and repository %p (missing config %p) gives %p",
  (status, productRepositories, repository, missingConfig, expected) => {
    expect(
      startBlocker({ status, productRepositories, repository, missingConfig }),
    ).toBe(expected);
  },
);
