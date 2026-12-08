import { describe, expect, test } from "bun:test";

import { startBlocker } from "@/server/domain/start-blocker";

test.each([
  ["running", ["a/b"], "a/b", null, null],
  ["todo", undefined, null, null, "no_product"],
  ["todo", [], null, null, "no_repository"],
  ["todo", ["a/b", "a/c"], null, null, "repository_not_chosen"],
  ["todo", ["a/b"], "a/b", "missing_config", "missing_config"],
  ["todo", ["a/b"], "a/b", "invalid_config", "invalid_config"],
  ["todo", ["a/b"], "a/b", "config_present", "config_present"],
  ["paused", ["a/b"], "a/b", "config_present", null],
  ["todo", ["a/b"], "a/b", "setup_in_progress", "setup_in_progress"],
  ["paused", ["a/b"], "a/b", "setup_in_progress", null],
  ["todo", ["a/b"], "a/b", null, null],
] as const)(
  "status %s with repositories %p and repository %p (block %p) gives %p",
  (status, productRepositories, repository, block, expected) => {
    expect(
      startBlocker({
        status,
        productRepositories,
        repository,
        block,
        awaitingApproval: false,
      }),
    ).toBe(expected);
  },
);

describe("startBlocker for repository checks", () => {
  const READY = {
    productRepositories: ["acme/web"],
    repository: "acme/web",
    awaitingApproval: false,
  } as const;

  test.each([
    ["not found", "not_found"],
    ["outside the owners", "owner_outside"],
    ["no push", "no_push"],
    ["archived", "archived"],
  ] as const)("answers the denial of a todo item (%s)", (_case, block) => {
    expect(startBlocker({ ...READY, status: "todo", block })).toBe(block);
  });

  test("answers the denial of a paused item", () => {
    expect(startBlocker({ ...READY, status: "paused", block: "no_push" })).toBe(
      "no_push",
    );
  });

  test.each([
    ["no mark", null],
    ["missing config mark", "missing_config"],
    ["invalid config mark", "invalid_config"],
  ] as const)("answers nothing for a paused item (%s)", (_case, block) => {
    expect(startBlocker({ ...READY, status: "paused", block })).toBeNull();
  });
});

describe("startBlocker for CI checks", () => {
  const READY = {
    productRepositories: ["acme/web"],
    repository: "acme/web",
    block: "ci_exposure",
    awaitingApproval: false,
  } as const;

  test.each([["todo"], ["paused"]] as const)(
    "answers the CI mark (%s)",
    (status) => {
      expect(startBlocker({ ...READY, status })).toBe("ci_exposure");
    },
  );
});

describe("startBlocker for config drafts", () => {
  const READY = {
    status: "todo",
    productRepositories: ["acme/web"],
    repository: "acme/web",
  } as const;

  test("asks to review the draft when the repository's draft awaits approval", () => {
    expect(
      startBlocker({
        ...READY,
        block: "missing_config",
        awaitingApproval: true,
      }),
    ).toBe("config_awaiting_approval");
  });

  test("keeps the missing config otherwise", () => {
    expect(
      startBlocker({
        ...READY,
        block: "missing_config",
        awaitingApproval: false,
      }),
    ).toBe("missing_config");
  });

  test("answers nothing for a paused item whose draft awaits approval", () => {
    expect(
      startBlocker({
        ...READY,
        status: "paused",
        block: "missing_config",
        awaitingApproval: true,
      }),
    ).toBeNull();
  });

  test("ignores the draft for other marks", () => {
    expect(
      startBlocker({ ...READY, block: "no_push", awaitingApproval: true }),
    ).toBe("no_push");
  });
});
