import { describe, expect, test } from "bun:test";

import type { WriteFailure } from "@/server/application/ports/github-reviews";
import type { ReturnedFailure } from "@/server/domain/internal-error";
import {
  GH_FAILURE_JUDGES,
  pullRequestHostJudges,
} from "@/server/infrastructure/gh/gh-returned-failures";

describe("the failures of the gh ports", () => {
  test("keeps the kind that a reading port returns", () => {
    const { findById } = GH_FAILURE_JUDGES.repositories;

    expect(findById({ ok: false, failure: "gh_timeout" }, ["R_1"])).toBe(
      "gh_timeout",
    );
  });

  test("does not count a label that GitHub refused to make", () => {
    const { createLabel } = GH_FAILURE_JUDGES.issues;

    expect(
      createLabel({ ok: false, failure: "refused" }, ["acme/blog", "afk"]),
    ).toBeUndefined();
  });

  test.each<WriteFailure>([
    "rejected",
    "unknown",
    "rate_limited",
    "pending_exists",
    "unresolvable",
    "commit_rejected",
  ])("leaves a write that was %s to the port, which tells it", (outcome) => {
    const input = {
      repository: "acme/blog",
      sha: "a".repeat(40),
      context: "afk/review",
      state: "success" as const,
      description: "Reviewed",
    };

    expect(
      GH_FAILURE_JUDGES.reviews.setStatus({ ok: false, outcome }, [input]),
    ).toBeUndefined();
  });

  test.each([true, false])(
    "leaves a login check that answered %p to the port",
    (loggedIn) => {
      expect(GH_FAILURE_JUDGES.login.check(loggedIn, [])).toBeUndefined();
    },
  );
});

describe("the failures of a repository creation", () => {
  const { createPrivate } = GH_FAILURE_JUDGES.repositoryCreator;

  test("leaves a creation whose end is not known to the port, which tells it", () => {
    expect(
      createPrivate({ ok: false, outcome: "unknown" }, ["a/b"]),
    ).toBeUndefined();
  });

  test("keeps the kind of a gh that failed", () => {
    expect(
      createPrivate({ ok: false, outcome: "refused", code: "gh_network" }, [
        "a/b",
      ]),
    ).toBe("gh_network");
  });

  test("does not count a creation that GitHub refused", () => {
    expect(
      createPrivate({ ok: false, outcome: "refused", code: "name_taken" }, [
        "a/b",
      ]),
    ).toBeUndefined();
  });

  test("does not count a creation that worked", () => {
    expect(
      createPrivate({ ok: true, fullName: "a/b" }, ["a/b"]),
    ).toBeUndefined();
  });
});

describe("the failures of the pull request host", () => {
  const INPUT = { fullName: "acme/blog", number: 1, label: "afk" };

  test.each<[string, boolean, ReturnedFailure]>([
    ["gh pr edit could not run or did not finish", false, "gh_timeout"],
    [
      "gh pr edit failed: error connecting to api.github.com",
      false,
      "gh_network",
    ],
    [
      "git push failed: fatal: Could not resolve host: github.com",
      false,
      "gh_network",
    ],
    [
      "gh pr edit failed: HTTP 401: Bad credentials",
      false,
      "gh_unauthenticated",
    ],
    ["gh pr edit failed: HTTP 401: Bad credentials", true, "gh_token_rejected"],
    ["gh pr edit failed: something else", false, "gh_unexpected"],
  ])(
    "reads %p with a token of the environment %p",
    (detail, envToken, kind) => {
      const { addLabel } = pullRequestHostJudges(envToken);

      expect(addLabel({ ok: false, detail }, [INPUT])).toBe(kind);
    },
  );

  test("does not count a success", () => {
    const { addLabel } = pullRequestHostJudges(false);

    expect(addLabel({ ok: true, detail: "" }, [INPUT])).toBeUndefined();
  });
});
