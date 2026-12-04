import { describe, expect, test } from "bun:test";

import { parseGhCall, pullRequestUrl, stateJson } from "./fake-gh";

describe("parseGhCall", () => {
  test.each([
    [
      "login check",
      ["auth", "status", "--hostname", "github.com"],
      { kind: "auth_status" },
    ],
    [
      "repository lookup",
      [
        "repo",
        "view",
        "--json",
        "nameWithOwner,isFork,parent",
        "--",
        "acme/store-web",
      ],
      { kind: "repo_view", reference: "acme/store-web" },
    ],
    [
      "pull request creation",
      [
        "pr",
        "create",
        "-R",
        "acme/store-web",
        "--head",
        "feature/afk-1",
        "--base",
        "main",
        "--title",
        "t",
        "--body-file",
        "/tmp/body.md",
      ],
      { kind: "pr_create", repository: "acme/store-web" },
    ],
    [
      "pull request state",
      ["pr", "view", "7", "-R", "acme/store-web", "--json", "state"],
      { kind: "pr_view", number: 7 },
    ],
  ] as const)("reads the call the factory makes (%s)", (_case, args, call) => {
    expect(parseGhCall(args)).toEqual(call);
  });

  test.each([
    ["pull request list", ["pr", "list", "-R", "acme/store-web"]],
    ["pull request creation without a repository", ["pr", "create"]],
    ["pull request state with a bad number", ["pr", "view", "x", "--json"]],
    ["repository lookup without a name", ["repo", "view"]],
    ["nothing", []],
  ])("refuses a call it does not imitate (%s)", (_case, args) => {
    expect(parseGhCall(args).kind).toBe("unsupported");
  });
});

describe("pullRequestUrl", () => {
  test("points at the pull request on GitHub", () => {
    expect(pullRequestUrl("acme/store-web", 3)).toBe(
      "https://github.com/acme/store-web/pull/3",
    );
  });
});

describe("stateJson", () => {
  test.each([
    ["merged", "MERGED\n", '{"state":"MERGED"}'],
    ["closed", "CLOSED", '{"state":"CLOSED"}'],
    ["nothing written", undefined, '{"state":"OPEN"}'],
    ["unknown word", "DRAFT", '{"state":"OPEN"}'],
  ])("answers the written state or open (%s)", (_case, saved, json) => {
    expect(stateJson(saved)).toBe(json);
  });
});
