/**
 * 偽の gh が、本物のアダプターの問い合わせを、どう扱うかの一覧。
 *
 * `fake-gh-queries.small.test.ts` が、見分けが1つの行にだけ当たることを確かめる。
 * `fake-gh-queries.medium.test.ts` が、本物のアダプターが export する問い合わせが、この一覧にあることを確かめる。
 */

import * as ciExposure from "@/server/infrastructure/gh/gh-ci-exposure";
import * as ciJobs from "@/server/infrastructure/gh/gh-ci-jobs";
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

/** 表(`GRAPHQL_ROUTES`)の1行が答える問い合わせ。名前と、本物の文と、答える行の名前。 */
export const SERVED_BY_ROUTE: readonly (readonly [string, string, string])[] = [
  [
    "gh-pull-request-states",
    pullRequestStates.queryOf(2),
    "isPullRequestStateBatchQuery",
  ],
  ["gh-merge-checks", mergeChecks.queryOf(2), "isMergeChecksQuery"],
  [
    "gh-merge-checks DEFAULT_BRANCH_HEAD_QUERY",
    mergeChecks.DEFAULT_BRANCH_HEAD_QUERY,
    "isDefaultBranchHeadQuery",
  ],
  [
    "gh-merge-checks DEFAULT_BRANCH_CI_QUERY",
    mergeChecks.DEFAULT_BRANCH_CI_QUERY,
    "isDefaultBranchCiQuery",
  ],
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
    "gh-review-pull-requests HEAD_CHECKS_QUERY",
    reviewPullRequests.HEAD_CHECKS_QUERY,
    "isPullRequestHeadChecksQuery",
  ],
  [
    "gh-review-pull-requests HEAD_CHECKS_WITHOUT_JOBS_QUERY",
    reviewPullRequests.HEAD_CHECKS_WITHOUT_JOBS_QUERY,
    "isPullRequestHeadChecksQuery",
  ],
  ["gh-ci-jobs CI_CHECKS_QUERY", ciJobs.CI_CHECKS_QUERY, "isCiChecksQuery"],
  [
    "gh-ci-jobs CI_CHECKS_WITHOUT_JOBS_QUERY",
    ciJobs.CI_CHECKS_WITHOUT_JOBS_QUERY,
    "isCiChecksQuery",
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

/** `graphqlAnswer` が答える問い合わせ。リポジトリを読む読み出しである。 */
export const SERVED_BY_GRAPHQL_ANSWER: readonly (readonly [string, string])[] =
  [
    ["gh-repositories LIST_QUERY", repositories.LIST_QUERY],
    ["gh-repositories NODE_QUERY", repositories.NODE_QUERY],
    ["gh-repositories NAME_QUERY", repositories.NAME_QUERY],
    ["gh-ci-exposure", ciExposure.PROTECTION_RULES_QUERY],
    ["gh-workflow-files ENTRIES_QUERY", workflowFiles.ENTRIES_QUERY],
    ["gh-workflow-files contentsQuery", workflowFiles.contentsQuery(2)],
  ];

/** パイプラインが呼ばないので、偽の gh が答えない問い合わせ。エージェントの MCP の読み出し(`gh-reader`)だけが使う。 */
export const NOT_SERVED: readonly string[] = [
  readerGraphql.PULL_REQUEST_LIST_QUERY,
  readerGraphql.ISSUE_LIST_QUERY,
  readerGraphql.PULL_REQUEST_AUTHOR_QUERY,
  readerGraphql.ISSUE_AUTHOR_QUERY,
];
