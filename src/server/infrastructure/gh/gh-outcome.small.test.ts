import { describe, expect, test } from "bun:test";

import type { GhFailure } from "@/server/domain/gh-failure";
import {
  judgeGraphql,
  refusalsOf,
  tellUnwritten,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import type { CappedCommandResult } from "@/server/infrastructure/process/spawn-command";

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

describe("tellUnwritten", () => {
  function told(result: CappedCommandResult, envToken = false) {
    const failures: GhFailure[] = [];
    tellUnwritten((failure) => failures.push(failure), result, envToken);
    return failures;
  }

  function graphqlErrors(...types: string[]) {
    return {
      exitCode: 1,
      stdout: JSON.stringify({ errors: types.map((type) => ({ type })) }),
      stderr: "gh: message\n",
    };
  }

  function failed(stderr: string, exitCode = 1) {
    return { exitCode, stdout: "", stderr };
  }

  test.each<[string, CappedCommandResult, GhFailure]>([
    ["a gh that is not there", "not_started", "gh_missing"],
    ["a timeout", "stopped", "gh_timeout"],
    ["an output that is too large", "too_large", "gh_unexpected"],
    ["a login that is needed", failed("", 4), "gh_unauthenticated"],
    ["an answer that cannot be read", failed("", 0), "gh_unexpected"],
    ["a GraphQL rate limit", graphqlErrors("RATE_LIMITED"), "gh_rate_limited"],
    [
      "a refusal together with an error that is not known",
      graphqlErrors("FORBIDDEN", "INTERNAL"),
      "gh_unexpected",
    ],
    ["too many requests", failed("gh: HTTP 429"), "gh_rate_limited"],
    [
      "a rate limit by HTTP 403",
      failed("gh: API rate limit exceeded (HTTP 403)"),
      "gh_rate_limited",
    ],
    [
      "a token that is rejected",
      failed("gh: Bad credentials (HTTP 401)"),
      "gh_unauthenticated",
    ],
    ["a failure of GitHub", failed("gh: Bad Gateway (HTTP 502)"), "gh_network"],
    ["an error that is not known", failed("something odd"), "gh_unexpected"],
  ])("tells %s", (_case, result, failure) => {
    expect(told(result)).toEqual([failure]);
  });

  test("tells a token of the environment that is rejected", () => {
    expect(told(failed("gh: Bad credentials (HTTP 401)"), true)).toEqual([
      "gh_token_rejected",
    ]);
  });

  test.each<[string, CappedCommandResult]>([
    ["GraphQL", graphqlErrors("NOT_FOUND", "FORBIDDEN")],
    ["HTTP 403", failed("gh: Forbidden (HTTP 403)")],
    ["HTTP 422", failed("gh: Unprocessable Entity (HTTP 422)")],
  ])("does not tell what GitHub refused by %s", (_case, result) => {
    expect(told(result)).toEqual([]);
  });
});

describe("judgeGraphql", () => {
  const ANSWER = '{"data":{"viewer":{"login":"me"}}}';
  const NOT_FOUND_BODY =
    '{"data":{"viewer":{"login":"me"},"node":null},"errors":[{"type":"NOT_FOUND","message":"Could not resolve to a node"}]}';
  const FORBIDDEN_BODY =
    '{"data":{"viewer":{"login":"me","repositories":{"nodes":[null]}}},"errors":[{"type":"FORBIDDEN","message":"Resource protected by organization SAML enforcement."}]}';
  const MIXED_BODY =
    '{"data":{},"errors":[{"type":"FORBIDDEN"},{"type":"NOT_FOUND"}]}';

  test("reads an error of a given answer type as an answer", () => {
    const body = { errors: [{ type: "MAX_NODE_LIMIT_EXCEEDED" }] };

    expect(
      judgeGraphql(
        { exitCode: 1, stdout: JSON.stringify(body), stderr: "gh: limit\n" },
        false,
        new Set(["MAX_NODE_LIMIT_EXCEEDED"]),
      ),
    ).toEqual({ ok: true, body });
  });

  test("returns the parsed body of a successful call", () => {
    const result = judgeGraphql(
      { exitCode: 0, stdout: ANSWER, stderr: "" },
      false,
    );

    expect(result).toEqual({
      ok: true,
      body: { data: { viewer: { login: "me" } } },
    });
  });

  test.each([
    ["a missing object", NOT_FOUND_BODY],
    ["an organization that blocks the token", FORBIDDEN_BODY],
    ["both", MIXED_BODY],
  ])("returns the body when every error is an answer (%s)", (_case, body) => {
    const result = judgeGraphql(
      { exitCode: 1, stdout: body, stderr: "gh: x\n" },
      false,
    );

    expect(result).toEqual({ ok: true, body: JSON.parse(body) });
  });

  test.each<[string, Parameters<typeof judgeGraphql>[0], boolean, GhFailure]>([
    ["gh could not start", "not_started", false, "gh_missing"],
    ["gh was stopped at the deadline", "stopped", false, "gh_timeout"],
    ["the output of gh was too large", "too_large", false, "gh_unexpected"],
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
      "graphql rate limit",
      {
        exitCode: 1,
        stdout:
          '{"errors":[{"type":"RATE_LIMITED","message":"API rate limit exceeded for user ID 1."}]}',
        stderr: "gh: API rate limit exceeded for user ID 1.\n",
      },
      false,
      "gh_rate_limited",
    ],
    [
      "rate limit beside an answer",
      {
        exitCode: 1,
        stdout:
          '{"data":{},"errors":[{"type":"FORBIDDEN"},{"type":"RATE_LIMITED"}]}',
        stderr: "",
      },
      false,
      "gh_rate_limited",
    ],
    [
      "saved token rejected",
      { exitCode: 1, stdout: "", stderr: "gh: Bad credentials (HTTP 401)\n" },
      false,
      "gh_unauthenticated",
    ],
    [
      "environment token rejected",
      { exitCode: 1, stdout: "", stderr: "gh: Bad credentials (HTTP 401)\n" },
      true,
      "gh_token_rejected",
    ],
    [
      "token rejected, status first",
      {
        exitCode: 1,
        stdout: "",
        stderr: "HTTP 401: Bad credentials (https://api.github.com/graphql)\n",
      },
      false,
      "gh_unauthenticated",
    ],
    [
      "rest rate limit",
      {
        exitCode: 1,
        stdout: "",
        stderr: "gh: API rate limit exceeded for user ID 1. (HTTP 403)\n",
      },
      false,
      "gh_rate_limited",
    ],
    [
      "secondary rate limit",
      {
        exitCode: 1,
        stdout: "",
        stderr: "gh: You have exceeded a secondary rate limit. (HTTP 403)\n",
      },
      false,
      "gh_rate_limited",
    ],
    [
      "dns failure",
      {
        exitCode: 1,
        stdout: "",
        stderr:
          "error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com\n",
      },
      false,
      "gh_network",
    ],
    [
      "refused connection",
      {
        exitCode: 1,
        stdout: "",
        stderr:
          'Post "https://api.github.com/graphql": dial tcp 140.82.112.6:443: connect: connection refused\n',
      },
      false,
      "gh_network",
    ],
    [
      "tls timeout",
      { exitCode: 1, stdout: "", stderr: "net/http: TLS handshake timeout\n" },
      false,
      "gh_network",
    ],
    [
      "server error at GitHub",
      { exitCode: 1, stdout: "", stderr: "gh: HTTP 502\n" },
      false,
      "gh_network",
    ],
    [
      "other graphql error",
      {
        exitCode: 1,
        stdout:
          '{"errors":[{"type":"INTERNAL","message":"Something went wrong while executing your query."}]}',
        stderr: "gh: Something went wrong while executing your query.\n",
      },
      false,
      "gh_unexpected",
    ],
    [
      "answer and another error",
      {
        exitCode: 1,
        stdout:
          '{"data":{},"errors":[{"type":"FORBIDDEN"},{"type":"INTERNAL"}]}',
        stderr: "gh: x\n",
      },
      false,
      "gh_unexpected",
    ],
    [
      "error without a type",
      {
        exitCode: 1,
        stdout: '{"errors":[{"message":"x"}]}',
        stderr: "gh: x\n",
      },
      false,
      "gh_unexpected",
    ],
  ])("classifies the failure (%s)", (_case, result, envToken, failure) => {
    expect(judgeGraphql(result, envToken)).toEqual({ ok: false, failure });
  });
});

describe("refusalsOf", () => {
  // 0番目から2番目までのうち、断られたものの番号。
  const refusedOf = (body: unknown) => [0, 1, 2].filter(refusalsOf(body));

  test.each<[string, unknown, number[]]>([
    ["no error", { data: {} }, []],
    ["a body that is not an answer", undefined, []],
    [
      "one refused node",
      { errors: [{ type: "FORBIDDEN", path: ["nodes", 1] }] },
      [1],
    ],
    [
      "one refused field",
      { errors: [{ type: "FORBIDDEN", path: ["nodes", 1, "editor"] }] },
      [1],
    ],
    [
      "a missing node",
      { errors: [{ type: "NOT_FOUND", path: ["nodes", 1] }] },
      [],
    ],
    [
      "a refusal without a place",
      { errors: [{ type: "FORBIDDEN" }] },
      [0, 1, 2],
    ],
    [
      "a refusal next to an error whose place cannot be read",
      {
        errors: [
          { type: "NOT_FOUND", path: "nodes" },
          { type: "FORBIDDEN", path: ["nodes", 2] },
        ],
      },
      [2],
    ],
  ])("finds the refused nodes of %s", (_case, body, expected) => {
    expect(refusedOf(body)).toEqual(expected);
  });
});
