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
  ["todo", ["a/b"], "a/b", "extension_denied", "extension_denied"],
  ["paused", ["a/b"], "a/b", "extension_denied", null],
  ["todo", ["a/b"], "a/b", "extension_unavailable", "extension_unavailable"],
  ["paused", ["a/b"], "a/b", "extension_unavailable", null],
  ["todo", ["a/b"], "a/b", "extension_invalid", "extension_invalid"],
  ["paused", ["a/b"], "a/b", "extension_invalid", null],
  ["todo", ["a/b"], "a/b", "investigation_backlog", "investigation_backlog"],
  ["paused", ["a/b"], "a/b", "investigation_backlog", null],
  ["todo", ["a/b"], "a/b", "ci_running", "ci_running"],
  ["paused", ["a/b"], "a/b", "ci_running", null],
  ["awaiting_input", ["a/b"], "a/b", "ci_running", null],
  ["todo", ["a/b"], "a/b", "repository_busy", "repository_busy"],
  ["paused", ["a/b"], "a/b", "repository_busy", "repository_busy"],
  ["awaiting_input", ["a/b"], "a/b", "repository_busy", "repository_busy"],
  ["in_review", ["a/b"], "a/b", "repository_busy", "repository_busy"],
  ["todo", ["a/b"], "a/b", "pull_request_busy", "pull_request_busy"],
  ["paused", ["a/b"], "a/b", "pull_request_busy", "pull_request_busy"],
  ["awaiting_input", ["a/b"], "a/b", "pull_request_busy", "pull_request_busy"],
  ["in_review", ["a/b"], "a/b", "pull_request_busy", "pull_request_busy"],
  ["todo", ["a/b"], "a/b", "docker_busy", "docker_busy"],
  ["paused", ["a/b"], "a/b", "docker_busy", "docker_busy"],
  ["awaiting_input", ["a/b"], "a/b", "docker_busy", "docker_busy"],
  ["in_review", ["a/b"], "a/b", "docker_busy", "docker_busy"],
  ["in_review", ["a/b"], "a/b", "no_push", null],
  ["in_review", ["a/b"], "a/b", "ci_running", null],
  ["in_review", ["a/b"], "a/b", null, null],
  ["running", ["a/b"], "a/b", "repository_busy", null],
  ["todo", ["a/b"], "a/b", null, null],
] as const)(
  "status %s with repositories %p and repository %p (block %p) gives %p",
  (status, productRepositories, repository, block, expected) => {
    expect(
      startBlocker({
        status,
        productRepositories,
        repository,
        waitsForStartAfter: false,
        block,
      }),
    ).toBe(expected);
  },
);

describe("startBlocker for a start time that has not come", () => {
  const WAITING = {
    productRepositories: ["acme/web"],
    repository: "acme/web",
    waitsForStartAfter: true,
    block: null,
  } as const;

  test("answers the wait of a todo item", () => {
    expect(startBlocker({ ...WAITING, status: "todo" })).toBe("scheduled");
  });

  test("answers what a person has to decide before the wait", () => {
    expect(
      startBlocker({
        ...WAITING,
        status: "todo",
        productRepositories: undefined,
        repository: null,
      }),
    ).toBe("no_product");
  });

  test("answers the wait before a mark of an earlier check", () => {
    expect(
      startBlocker({ ...WAITING, status: "todo", block: "missing_config" }),
    ).toBe("scheduled");
  });

  test("answers nothing for an item on hold", () => {
    expect(startBlocker({ ...WAITING, status: "on_hold" })).toBeNull();
  });
});

describe("startBlocker for repository checks", () => {
  const READY = {
    productRepositories: ["acme/web"],
    repository: "acme/web",
    waitsForStartAfter: false,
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

  test("answers the denial of an item that waits for input", () => {
    expect(
      startBlocker({ ...READY, status: "awaiting_input", block: "no_push" }),
    ).toBe("no_push");
  });

  test.each([
    ["no mark", null],
    ["missing config mark", "missing_config"],
    ["invalid config mark", "invalid_config"],
  ] as const)("answers nothing for a paused item (%s)", (_case, block) => {
    expect(startBlocker({ ...READY, status: "paused", block })).toBeNull();
  });

  test.each([
    ["no mark", null],
    ["missing config mark", "missing_config"],
    ["invalid config mark", "invalid_config"],
    ["extension denied mark", "extension_denied"],
    ["extension unavailable mark", "extension_unavailable"],
    ["investigation backlog mark", "investigation_backlog"],
  ] as const)(
    "answers nothing for an item that waits for input (%s)",
    (_case, block) => {
      expect(
        startBlocker({ ...READY, status: "awaiting_input", block }),
      ).toBeNull();
    },
  );
});

describe("startBlocker for the waits of a run that is about to start", () => {
  const MARKED = {
    productRepositories: ["acme/web"],
    repository: "acme/web",
    waitsForStartAfter: false,
  } as const;

  test.each(
    (["todo", "paused", "awaiting_input", "in_review"] as const).flatMap(
      (status) =>
        (
          [
            "repository_busy",
            "pull_request_busy",
            "docker_busy",
            "docker_not_ready",
            "docker_login_missing",
            "docker_github_login",
          ] as const
        ).map((block) => [block, status] as const),
    ),
  )("answers %s for an item that is %s", (block, status) => {
    expect(startBlocker({ ...MARKED, status, block })).toBe(block);
  });
});
