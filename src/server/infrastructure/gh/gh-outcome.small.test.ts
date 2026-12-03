import { describe, expect, test } from "bun:test";

import type { RepositoryLookupResult } from "@/server/domain/repository";
import {
  type GhOutcome,
  judgeAuthStatus,
  judgeRepoView,
  usesEnvToken,
  withAuthStatus,
} from "@/server/infrastructure/gh/gh-outcome";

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
    const view = outcome(0, {
      stdout:
        '{"isFork":false,"nameWithOwner":"Acme/Blog-Web","parent":null}\n',
    });

    expect(judgeRepoView(view, false)).toEqual({
      ok: true,
      fullName: "Acme/Blog-Web",
      isFork: false,
      parent: null,
    });
  });

  test.each([
    [
      "fork",
      '{"isFork":true,"nameWithOwner":"me/blog","parent":{"id":"R_1","name":"blog","owner":{"id":"U_1","login":"acme"}}}',
      "acme/blog",
    ],
    [
      "not a fork",
      '{"isFork":false,"nameWithOwner":"acme/blog","parent":null}',
      null,
    ],
    [
      "fork without its parent",
      '{"isFork":true,"nameWithOwner":"me/blog","parent":null}',
      null,
    ],
    ["parent left out", '{"isFork":true,"nameWithOwner":"me/blog"}', null],
    [
      "parent as a string",
      '{"isFork":true,"nameWithOwner":"me/blog","parent":"acme/blog"}',
      null,
    ],
    [
      "parent without the owner's login",
      '{"isFork":true,"nameWithOwner":"me/blog","parent":{"name":"blog","owner":{}}}',
      null,
    ],
    [
      "empty parent",
      '{"isFork":true,"nameWithOwner":"me/blog","parent":{}}',
      null,
    ],
  ])("reads the parent of a fork (%s)", (_case, stdout, parent) => {
    const view = judgeRepoView(outcome(0, { stdout }), false);

    expect(view.ok && view.parent).toBe(parent);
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
    [
      "JSON without isFork",
      outcome(0, { stdout: '{"nameWithOwner":"acme/blog","parent":null}' }),
    ],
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

describe("withAuthStatus", () => {
  const FOUND: RepositoryLookupResult = {
    ok: true,
    fullName: "acme/blog",
    isFork: false,
    parent: null,
  };
  const MISSING: RepositoryLookupResult = { ok: false, reason: "not_found" };
  const UNAVAILABLE: RepositoryLookupResult = {
    ok: false,
    reason: "gh_unavailable",
  };
  const LOGGED_OUT: RepositoryLookupResult = {
    ok: false,
    reason: "gh_unauthenticated",
  };

  test("turns every missing repository into a logged-out gh", () => {
    const answers = withAuthStatus(
      [FOUND, MISSING, UNAVAILABLE, MISSING],
      LOGGED_OUT,
    );

    expect(answers).toEqual([FOUND, LOGGED_OUT, UNAVAILABLE, LOGGED_OUT]);
  });

  test("keeps the answers when gh is logged in", () => {
    const answers = withAuthStatus([FOUND, MISSING], MISSING);

    expect(answers).toEqual([FOUND, MISSING]);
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
