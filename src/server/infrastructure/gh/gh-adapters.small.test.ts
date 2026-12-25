import { describe, expect, test } from "bun:test";

import {
  createGhAdapters,
  type GhLimits,
} from "@/server/infrastructure/gh/gh-adapters";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";

const LIMITS: GhLimits = {
  timeoutMs: 1,
  loginTimeoutMs: 2,
  publishTimeoutMs: 3,
  create: { timeoutMs: 4, maxStdoutBytes: 5 },
  list: { timeoutMs: 6, pageCap: 7 },
  comments: { timeoutMs: 8, pageCap: 9, maxStdoutBytes: 10 },
  issues: { timeoutMs: 11, pageCap: 12, maxStdoutBytes: 13 },
  reader: { timeoutMs: 14, maxStdoutBytes: 15 },
  replies: { timeoutMs: 16, maxStdoutBytes: 17 },
  reviews: { timeoutMs: 18, pageCap: 19, maxStdoutBytes: 20 },
};

function adapters() {
  return createGhAdapters(LIMITS, {
    env: {},
    reposDir: "/repos",
    registry: createProcessRegistry(),
    log: () => {},
    onFailure: () => {},
  });
}

// 確かめるのは、部品が揃うことだけである。部品ごとの上限の取り違え(例: comments と reviews の入れ替え)は、見つけられない。
// 上限の対応は、変更前の main.ts の組み立てと、手で突き合わせた。
describe("createGhAdapters", () => {
  test("builds every gh port the server uses", () => {
    expect(Object.keys(adapters()).sort()).toEqual([
      "ciExposure",
      "ciJobs",
      "comments",
      "issues",
      "login",
      "mergeChecks",
      "pullRequests",
      "reactions",
      "reader",
      "replies",
      "repositories",
      "repositoryCreator",
      "reviewPullRequests",
      "reviewPullRequestsForRequest",
      "reviewReplies",
      "reviews",
    ]);
  });

  test("builds two separate readers of the pull requests to review", () => {
    const { reviewPullRequests, reviewPullRequestsForRequest } = adapters();

    expect(reviewPullRequests).not.toBe(reviewPullRequestsForRequest);
  });
});
