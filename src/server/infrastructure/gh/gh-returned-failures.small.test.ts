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
      "gh pr edit failed: read tcp 192.0.2.1:50000->192.0.2.2:443: read: operation timed out",
      false,
      "gh_network",
    ],
    [
      "gh pr edit failed: HTTP 401: Bad credentials",
      false,
      "gh_unauthenticated",
    ],
    ["gh pr edit failed: HTTP 401: Bad credentials", true, "gh_token_rejected"],
    ["gh api failed: gh: HTTP 429", false, "gh_rate_limited"],
    [
      "gh api failed: gh: API rate limit exceeded (HTTP 403)",
      false,
      "gh_rate_limited",
    ],
    // 状態のない GraphQL の誤りは、断られたことと、GitHub の側の不調を、文から確かに見分けられない。
    [
      "gh pr create failed: GraphQL: Resource not accessible by integration (createPullRequest)",
      false,
      "gh_unexpected",
    ],
    ["gh pr edit failed: something else", false, "gh_unexpected"],
  ])(
    "reads %p with a token of the environment %p",
    (detail, envToken, kind) => {
      const { addLabel } = pullRequestHostJudges(envToken);

      expect(addLabel({ ok: false, detail }, [INPUT])).toBe(kind);
    },
  );

  test.each([
    "gh api failed: gh: Resource not accessible by integration (HTTP 403)",
    "gh api failed: gh: Validation Failed (HTTP 422)",
    "gh pr edit failed: HTTP 404: Not Found (https://api.github.com/graphql)",
  ])("does not count what GitHub refused: %p", (detail) => {
    const { addLabel } = pullRequestHostJudges(false);

    expect(addLabel({ ok: false, detail }, [INPUT])).toBeUndefined();
  });

  test.each<[string, ReturnedFailure]>([
    ["git push could not run or did not finish", "gh_timeout"],
    [
      "git push failed: fatal: Could not resolve host: github.com",
      "gh_network",
    ],
    [
      "git push failed: remote: error: GH006: Protected branch update failed",
      "git_failed",
    ],
    [
      "git push failed: fatal: unable to access 'https://github.com/acme/blog.git/': The requested URL returned error: 403",
      "git_failed",
    ],
    ["git init failed (exit 128)", "git_failed"],
  ])("reads the push that answered %p", (detail, kind) => {
    const { push } = pullRequestHostJudges(false);

    expect(
      push({ ok: false, detail }, [
        { fullName: "acme/blog", branch: "feat/a", sha: "a".repeat(40) },
      ]),
    ).toBe(kind);
  });

  test("does not count a success", () => {
    const { addLabel, push } = pullRequestHostJudges(false);

    expect(addLabel({ ok: true, detail: "" }, [INPUT])).toBeUndefined();
    expect(
      push({ ok: true, detail: "" }, [
        { fullName: "acme/blog", branch: "feat/a", sha: "a".repeat(40) },
      ]),
    ).toBeUndefined();
  });
});
