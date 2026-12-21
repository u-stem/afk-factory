import { describe, expect, test } from "bun:test";

import {
  GITHUB_INTAKE_FAILURE_TEXTS,
  type GithubIntakeFailure,
  githubIntakeFailureLines,
  githubIntakeFailureText,
  mergeGithubIntakeFailures,
} from "@/shared/github-intake-failure-text";

const BLOG: GithubIntakeFailure = {
  target: "repository",
  name: "acme/blog",
  reason: "gh_network",
};

describe("githubIntakeFailureText", () => {
  test("names a repository by owner/name", () => {
    expect(githubIntakeFailureText(BLOG)).toBe(
      "acme/blog: GitHub につながりません",
    );
  });

  test("names a product by its name", () => {
    expect(
      githubIntakeFailureText({
        target: "product",
        name: "Blog",
        reason: "label_prefix_invalid",
      }),
    ).toBe(
      "プロダクト「Blog」: ラベルの接頭辞が決まりに合わないので、読んでいません",
    );
  });

  test("tells only the reason when the round itself broke", () => {
    expect(
      githubIntakeFailureText({ target: "round", reason: "unexpected_error" }),
    ).toBe("読む途中で、思わぬ誤りが起きました");
  });

  test.each(Object.entries(GITHUB_INTAKE_FAILURE_TEXTS))(
    "has a sentence without a period for %s",
    (_reason, text) => {
      expect(text.length).toBeGreaterThan(0);
      expect(text.endsWith("。")).toBe(false);
    },
  );
});

describe("githubIntakeFailureLines", () => {
  test("lists every failure within the limit", () => {
    expect(githubIntakeFailureLines([BLOG], 1)).toEqual([
      "acme/blog: GitHub につながりません",
    ]);
  });

  test("counts the failures beyond the limit", () => {
    const shop: GithubIntakeFailure = {
      target: "repository",
      name: "acme/shop",
      reason: "repository_unreadable",
    };
    expect(githubIntakeFailureLines([BLOG, shop, BLOG], 1)).toEqual([
      "acme/blog: GitHub につながりません",
      "ほか2件",
    ]);
  });
});

describe("mergeGithubIntakeFailures", () => {
  test("keeps the first of the same failures, in order", () => {
    const round: GithubIntakeFailure = {
      target: "round",
      reason: "unexpected_error",
    };
    const other: GithubIntakeFailure = { ...BLOG, reason: "gh_timeout" };
    expect(
      mergeGithubIntakeFailures([
        [BLOG, round],
        [round, BLOG, other],
      ]),
    ).toEqual([BLOG, round, other]);
  });
});
