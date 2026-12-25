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

  test.each<[WriteFailure, ReturnedFailure | undefined]>([
    ["rejected", "gh_unexpected"],
    ["unknown", "gh_unexpected"],
    ["rate_limited", "gh_rate_limited"],
    ["pending_exists", undefined],
    ["unresolvable", undefined],
    ["commit_rejected", undefined],
  ])("reads a write that was %s as %s", (outcome, kind) => {
    const input = {
      repository: "acme/blog",
      sha: "a".repeat(40),
      context: "afk/review",
      state: "success" as const,
      description: "Reviewed",
    };

    expect(
      GH_FAILURE_JUDGES.reviews.setStatus({ ok: false, outcome }, [input]),
    ).toBe(kind);
  });

  test("does not count a thread that is gone", () => {
    expect(
      GH_FAILURE_JUDGES.replies.resolveThread({ ok: false, outcome: "gone" }, [
        { threadId: "PRRT_1" },
      ]),
    ).toBeUndefined();
  });

  test("does not count what was written", () => {
    expect(
      GH_FAILURE_JUDGES.reactions.addEyes({ ok: true }, [
        { subjectId: "IC_1" },
      ]),
    ).toBeUndefined();
  });

  test("does not count a login that works", () => {
    expect(GH_FAILURE_JUDGES.login.check(true, [])).toBeUndefined();
  });
});

describe("the failures of a repository creation", () => {
  const { createPrivate } = GH_FAILURE_JUDGES.repositoryCreator;

  test("counts a creation whose end is not known", () => {
    expect(createPrivate({ ok: false, outcome: "unknown" }, ["a/b"])).toBe(
      "gh_unexpected",
    );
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
