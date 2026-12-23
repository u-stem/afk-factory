import { describe, expect, test } from "bun:test";

import type { GhFailure } from "@/server/domain/gh-failure";
import {
  judgeRest,
  judgeRestText,
} from "@/server/infrastructure/gh/gh-rest-outcome";

type Result = Parameters<typeof judgeRest>[0];

function failedWith(stderr: string): Result {
  return { exitCode: 1, stdout: "", stderr };
}

describe("judgeRestText", () => {
  test("returns the output of a successful call as it is", () => {
    expect(
      judgeRestText({ exitCode: 0, stdout: "not json\n", stderr: "" }, false),
    ).toEqual({ kind: "text", text: "not json\n" });
  });

  test("reads a refusal by GitHub as unreadable", () => {
    expect(judgeRestText(failedWith("gh: HTTP 410\n"), false)).toEqual({
      kind: "unreadable",
    });
  });
});

describe("judgeRest", () => {
  test("returns the parsed body of a successful call", () => {
    expect(
      judgeRest({ exitCode: 0, stdout: '{"enabled":true}', stderr: "" }, false),
    ).toEqual({ kind: "body", body: { enabled: true } });
  });

  test.each([
    ["not found", "gh: Not Found (HTTP 404)\n"],
    ["not found without a message", "gh: HTTP 404\n"],
    [
      "no admin rights",
      "gh: Must have admin rights to Repository. (HTTP 403)\n",
    ],
    [
      "not accessible",
      "gh: Resource not accessible by integration (HTTP 403)\n",
    ],
    ["bad request", "gh: Bad Request (HTTP 400)\n"],
    ["gone", "gh: Gone (HTTP 410)\n"],
    ["validation failed", "gh: Validation Failed (HTTP 422)\n"],
    ["legal reasons", "gh: Unavailable For Legal Reasons (HTTP 451)\n"],
  ])("reads a refusal by GitHub as unreadable (%s)", (_case, stderr) => {
    expect(judgeRest(failedWith(stderr), false)).toEqual({
      kind: "unreadable",
    });
  });

  test.each<[string, Result, boolean, GhFailure]>([
    ["gh could not start", "not_started", false, "gh_missing"],
    ["gh was stopped at the deadline", "stopped", false, "gh_timeout"],
    [
      "no login",
      {
        exitCode: 4,
        stdout: "",
        stderr: "To get started with GitHub CLI, please run:  gh auth login\n",
      },
      false,
      "gh_unauthenticated",
    ],
    [
      "unreadable answer",
      { exitCode: 0, stdout: "not json", stderr: "" },
      false,
      "gh_unexpected",
    ],
    [
      "unknown exit code",
      { exitCode: 2, stdout: "", stderr: "" },
      false,
      "gh_unexpected",
    ],
    [
      "a rejected login",
      failedWith("gh: Bad credentials (HTTP 401)\n"),
      false,
      "gh_unauthenticated",
    ],
    [
      "a rejected token",
      failedWith("gh: Bad credentials (HTTP 401)\n"),
      true,
      "gh_token_rejected",
    ],
    [
      "the rate limit as 403",
      failedWith("gh: API rate limit exceeded for user ID 1. (HTTP 403)\n"),
      false,
      "gh_rate_limited",
    ],
    [
      "the secondary rate limit",
      failedWith("gh: You have exceeded a secondary rate limit. (HTTP 403)\n"),
      false,
      "gh_rate_limited",
    ],
    [
      "too many requests",
      failedWith("gh: HTTP 429\n"),
      false,
      "gh_rate_limited",
    ],
    [
      "no connection",
      failedWith("error connecting to api.github.com\n"),
      false,
      "gh_network",
    ],
    ["a GitHub outage", failedWith("gh: HTTP 502\n"), false, "gh_network"],
    [
      "another failure",
      failedWith("gh: unknown error\n"),
      false,
      "gh_unexpected",
    ],
  ])("returns the kind of failure (%s)", (_case, result, envToken, failure) => {
    expect(judgeRest(result, envToken)).toEqual({ kind: "failed", failure });
  });
});
