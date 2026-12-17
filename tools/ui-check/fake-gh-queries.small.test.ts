import { describe, expect, test } from "bun:test";

import * as ciExposure from "@/server/infrastructure/gh/gh-ci-exposure";
import * as comments from "@/server/infrastructure/gh/gh-comments";
import * as issues from "@/server/infrastructure/gh/gh-issues";
import * as mergeChecks from "@/server/infrastructure/gh/gh-merge-checks";
import * as pullRequestStates from "@/server/infrastructure/gh/gh-pull-request-states";
import * as readerGraphql from "@/server/infrastructure/gh/gh-reader-graphql";
import * as repositories from "@/server/infrastructure/gh/gh-repositories";
import * as reviewPullRequests from "@/server/infrastructure/gh/gh-review-pull-requests";
import * as reviewReplies from "@/server/infrastructure/gh/gh-review-replies";
import * as reviews from "@/server/infrastructure/gh/gh-reviews";
import * as workflowFiles from "@/server/infrastructure/gh/gh-workflow-files";

import {
  graphqlAnswer,
  isCommentContentQuery,
  isCommentMetaQuery,
  isIssueChangesQuery,
  isIssueCommentBodiesQuery,
  isIssuesQuery,
  isIssueStatesQuery,
  isMergeChecksQuery,
  isPullRequestSnapshotQuery,
  isPullRequestsQuery,
  isPullRequestStateBatchQuery,
  isPullRequestStatesQuery,
  isReplyScanQuery,
  isViewerLoginQuery,
  isViewerReviewsQuery,
} from "./fake-gh";

// 偽の gh の入口(`main`)が、問い合わせの文から答え方を選ぶ見分けの関数。
const PREDICATES: readonly (readonly [string, (query: string) => boolean])[] = [
  ["isPullRequestStateBatchQuery", isPullRequestStateBatchQuery],
  ["isMergeChecksQuery", isMergeChecksQuery],
  ["isViewerLoginQuery", isViewerLoginQuery],
  ["isReplyScanQuery", isReplyScanQuery],
  ["isViewerReviewsQuery", isViewerReviewsQuery],
  ["isPullRequestStatesQuery", isPullRequestStatesQuery],
  ["isPullRequestSnapshotQuery", isPullRequestSnapshotQuery],
  ["isPullRequestsQuery", isPullRequestsQuery],
  ["isIssueStatesQuery", isIssueStatesQuery],
  ["isIssueChangesQuery", isIssueChangesQuery],
  ["isIssueCommentBodiesQuery", isIssueCommentBodiesQuery],
  ["isCommentMetaQuery", isCommentMetaQuery],
  ["isCommentContentQuery", isCommentContentQuery],
  ["isIssuesQuery", isIssuesQuery],
];

// 見分けの関数の1つが答える問い合わせ。名前と、本物の文と、答える関数。
const SERVED_BY_PREDICATE: readonly (readonly [string, string, string])[] = [
  [
    "gh-pull-request-states",
    pullRequestStates.queryOf(2),
    "isPullRequestStateBatchQuery",
  ],
  ["gh-merge-checks", mergeChecks.queryOf(2), "isMergeChecksQuery"],
  [
    "gh-reviews VIEWER_LOGIN_QUERY",
    reviews.VIEWER_LOGIN_QUERY,
    "isViewerLoginQuery",
  ],
  ["gh-review-replies", reviewReplies.REPLIES_QUERY, "isReplyScanQuery"],
  [
    "gh-reviews VIEWER_REVIEWS_QUERY",
    reviews.VIEWER_REVIEWS_QUERY,
    "isViewerReviewsQuery",
  ],
  [
    "gh-review-pull-requests STATE_QUERY",
    reviewPullRequests.STATE_QUERY,
    "isPullRequestStatesQuery",
  ],
  [
    "gh-review-pull-requests SNAPSHOT_QUERY",
    reviewPullRequests.SNAPSHOT_QUERY,
    "isPullRequestSnapshotQuery",
  ],
  [
    "gh-review-pull-requests QUERY",
    reviewPullRequests.QUERY,
    "isPullRequestsQuery",
  ],
  ["gh-issues STATE_QUERY", issues.STATE_QUERY, "isIssueStatesQuery"],
  ["gh-issues CHANGE_QUERY", issues.CHANGE_QUERY, "isIssueChangesQuery"],
  [
    "gh-issues COMMENT_BODY_QUERY",
    issues.COMMENT_BODY_QUERY,
    "isIssueCommentBodiesQuery",
  ],
  ["gh-comments META_QUERY", comments.META_QUERY, "isCommentMetaQuery"],
  ["gh-comments HEAD_QUERY", comments.HEAD_QUERY, "isCommentMetaQuery"],
  [
    "gh-comments CONTENT_QUERY",
    comments.CONTENT_QUERY,
    "isCommentContentQuery",
  ],
  ["gh-issues QUERY", issues.QUERY, "isIssuesQuery"],
];

// `graphqlAnswer` が答える問い合わせ。リポジトリを読む読み出しである。
const SERVED_BY_GRAPHQL_ANSWER: readonly (readonly [string, string])[] = [
  ["gh-repositories LIST_QUERY", repositories.LIST_QUERY],
  ["gh-repositories NODE_QUERY", repositories.NODE_QUERY],
  ["gh-repositories NAME_QUERY", repositories.NAME_QUERY],
  ["gh-ci-exposure", ciExposure.PROTECTION_RULES_QUERY],
  ["gh-workflow-files ENTRIES_QUERY", workflowFiles.ENTRIES_QUERY],
  ["gh-workflow-files contentsQuery", workflowFiles.contentsQuery(2)],
];

// 見本の流れが呼ばないので、偽の gh が答えない問い合わせ。エージェントの MCP の読み出し(`gh-reader`)だけが使う。
const NOT_SERVED = [
  readerGraphql.PULL_REQUEST_LIST_QUERY,
  readerGraphql.ISSUE_LIST_QUERY,
  readerGraphql.PULL_REQUEST_AUTHOR_QUERY,
  readerGraphql.ISSUE_AUTHOR_QUERY,
];

// 本物のアダプターが export する、問い合わせの文の定数。
const EXPORTED_QUERIES: readonly string[] = [
  ciExposure,
  comments,
  issues,
  readerGraphql,
  repositories,
  reviewPullRequests,
  reviewReplies,
  reviews,
  workflowFiles,
].flatMap((module) =>
  Object.entries(module).flatMap(([name, value]) =>
    name.endsWith("QUERY") && typeof value === "string" ? [value] : [],
  ),
);

function claimedBy(query: string): string[] {
  return PREDICATES.filter(([, claims]) => claims(query)).map(([name]) => name);
}

describe("the queries that the fake gh recognizes", () => {
  test.each(SERVED_BY_PREDICATE)(
    "gives %s to one predicate only",
    (_name, query, predicate) => {
      expect(claimedBy(query)).toEqual([predicate]);
    },
  );

  test.each(SERVED_BY_GRAPHQL_ANSWER)(
    "leaves %s to the answer of the repositories",
    (_name, query) => {
      expect(claimedBy(query)).toEqual([]);
    },
  );

  test.each(SERVED_BY_GRAPHQL_ANSWER)(
    "answers %s instead of refusing it",
    (_name, query) => {
      expect(
        graphqlAnswer({ kind: "graphql", query, variables: {} }, []).exitCode,
      ).not.toBe(2);
    },
  );

  test.each(NOT_SERVED.map((query) => [query.slice(0, 40), query]))(
    "refuses %s... that the flow never sends",
    (_name, query) => {
      expect([
        claimedBy(query),
        graphqlAnswer({ kind: "graphql", query, variables: {} }, []).exitCode,
      ]).toEqual([[], 2]);
    },
  );

  // 本物のアダプターが問い合わせを足したら、偽の gh が答えるか、答えないと決めるまで、このテストが落ちる。
  test("covers every query that the real adapters export", () => {
    const known = new Set([
      ...SERVED_BY_PREDICATE.map(([, query]) => query),
      ...SERVED_BY_GRAPHQL_ANSWER.map(([, query]) => query),
      ...NOT_SERVED,
    ]);

    expect(EXPORTED_QUERIES.filter((query) => !known.has(query))).toEqual([]);
  });
});
