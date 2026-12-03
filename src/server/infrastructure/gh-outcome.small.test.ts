import { describe, expect, test } from "bun:test";

import {
  type GhOutcome,
  judgeAuthStatus,
  judgeRepoView,
  usesEnvToken,
} from "@/server/infrastructure/gh-outcome";

const UNAUTHORIZED_STDERR =
  "HTTP 401: Bad credentials (https://api.github.com/graphql)\nTry authenticating with:  gh auth login -h github.com\n";

const NOT_FOUND_STDERR =
  "GraphQL: Could not resolve to a Repository with the name 'acme/nope'. (repository)\n";

function outcome(
  exitCode: number,
  output: { readonly stdout?: string; readonly stderr?: string } = {},
): GhOutcome {
  return { exitCode, stdout: output.stdout ?? "", stderr: output.stderr ?? "" };
}

describe("judgeRepoView", () => {
  test("returns the canonical name that gh prints", () => {
    const view = outcome(0, { stdout: '{"nameWithOwner":"Acme/Blog-Web"}\n' });

    expect(judgeRepoView(view, false)).toEqual({
      ok: true,
      fullName: "Acme/Blog-Web",
    });
  });

  test("reports a repository that gh cannot resolve", () => {
    const view = outcome(1, { stderr: NOT_FOUND_STDERR });

    expect(judgeRepoView(view, false)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each([
    [
      "authentication required",
      outcome(4, {
        stderr: "To get started with GitHub CLI, please run:  gh auth login\n",
      }),
    ],
    ["token rejected", outcome(1, { stderr: UNAUTHORIZED_STDERR })],
  ])("reports a gh that needs to log in (%s)", (_case, view) => {
    expect(judgeRepoView(view, false)).toEqual({
      ok: false,
      reason: "gh_unauthenticated",
    });
  });

  test("reports a token from the environment that GitHub rejects", () => {
    const view = outcome(1, { stderr: UNAUTHORIZED_STDERR });

    expect(judgeRepoView(view, true)).toEqual({
      ok: false,
      reason: "gh_token_rejected",
    });
  });

  test.each([
    ["did not finish", undefined],
    [
      "unexpected failure",
      outcome(1, { stderr: "error connecting to api.github.com\n" }),
    ],
    ["unknown exit code", outcome(2)],
    [
      "401 message with an unknown exit code",
      outcome(2, { stderr: "HTTP 401: Bad credentials\n" }),
    ],
    [
      "not-found message with an unknown exit code",
      outcome(2, { stderr: NOT_FOUND_STDERR }),
    ],
    ["output that is not JSON", outcome(0, { stdout: "oops" })],
    ["JSON without the name", outcome(0, { stdout: "{}" })],
  ])("reports gh as unavailable (%s)", (_case, view) => {
    expect(judgeRepoView(view, false)).toEqual({
      ok: false,
      reason: "gh_unavailable",
    });
  });
});

describe("judgeAuthStatus", () => {
  test("reports a logged-out gh", () => {
    const status = outcome(1, {
      stderr:
        "You are not logged into any GitHub hosts. To log in, run: gh auth login\n",
    });

    expect(judgeAuthStatus(status)).toEqual({
      ok: false,
      reason: "gh_unauthenticated",
    });
  });

  test.each([
    ["logged in", outcome(0)],
    ["unknown exit code", outcome(2)],
    ["did not finish", undefined],
  ])("keeps the repository as not found (%s)", (_case, status) => {
    expect(judgeAuthStatus(status)).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("usesEnvToken", () => {
  test.each([
    ["GH_TOKEN", { GH_TOKEN: "token" }],
    ["GITHUB_TOKEN", { GITHUB_TOKEN: "token" }],
  ])("finds a token in the environment (%s)", (_case, env) => {
    expect(usesEnvToken(env)).toBe(true);
  });

  test.each([
    ["none", {}],
    ["empty values", { GH_TOKEN: "", GITHUB_TOKEN: "" }],
  ])("finds no token in the environment (%s)", (_case, env) => {
    expect(usesEnvToken(env)).toBe(false);
  });
});
