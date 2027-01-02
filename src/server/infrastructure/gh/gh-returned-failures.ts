import type { CiExposureSource } from "@/server/application/ports/ci-exposure-source";
import type {
  CreateRepositoryAnswer,
  ExtensionRepositoryCreator,
} from "@/server/application/ports/extension-repository-creator";
import type { GhLogin } from "@/server/application/ports/gh-login";
import type { GithubCiJobs } from "@/server/application/ports/github-ci-jobs";
import type { GithubComments } from "@/server/application/ports/github-comments";
import type { GithubIssues } from "@/server/application/ports/github-issues";
import type { GithubMergeChecks } from "@/server/application/ports/github-merge-checks";
import type { GithubReactions } from "@/server/application/ports/github-reactions";
import type { GithubReader } from "@/server/application/ports/github-reader";
import type { GithubReplies } from "@/server/application/ports/github-replies";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import type { GithubReviewReplies } from "@/server/application/ports/github-review-replies";
import type { GithubReviews } from "@/server/application/ports/github-reviews";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import { GH_FAILURES, type GhFailure } from "@/server/domain/gh-failure";
import type { ReturnedFailure } from "@/server/domain/internal-error";
import { isOneOf } from "@/server/domain/is-one-of";
import type { FailureJudges } from "@/server/infrastructure/counted-port";
import { countedFailureOfText } from "@/server/infrastructure/gh/gh-outcome";
import { isGitNetworkFailure } from "@/server/infrastructure/git/git-returned-failures";

// gh の ports の答えから、失敗の種類(`GH_FAILURES`)を読む。
// 数えるのは、手元の環境か GitHub との間の失敗である。
// GitHub が、宛先やリポジトリの側の理由で答えたこと(ラベルを作る権限がない、名前がもうある、スレッドが消えているなど)は、数えない。

// 読む ports の答え。`failure` が、gh の失敗の種類でないもの(`refused`)は、GitHub の答えである。
function ofFailure(
  answer:
    | { readonly ok: true }
    | { readonly ok: false; readonly failure: GhFailure | "refused" },
): GhFailure | undefined {
  return answer.ok || answer.failure === "refused" ? undefined : answer.failure;
}

// 書く ports と、ログインの確かめ。失敗の理由は答えに残らないので、実装が知らせる(`onUnwritten` と `onUnread`)。ここで数えると、2回になる。
const toldByPort = (): undefined => undefined;

// 作られたか分からないこと(`unknown`)だけは、理由が答えに残らないので、実装が知らせる(`onUnwritten`)。
function ofCreation(answer: CreateRepositoryAnswer): GhFailure | undefined {
  if (answer.ok || answer.outcome === "unknown") return undefined;
  return isOneOf(GH_FAILURES, answer.code) ? answer.code : undefined;
}

const REPOSITORIES: FailureJudges<GithubRepositories> = {
  listViewerRepositories: ofFailure,
  findById: ofFailure,
  findByName: ofFailure,
};

const LOGIN: FailureJudges<GhLogin> = { check: toldByPort };

const CI_EXPOSURE: FailureJudges<CiExposureSource> = { read: ofFailure };

const REVIEW_PULL_REQUESTS: FailureJudges<GithubReviewPullRequests> = {
  readLabeledPullRequests: ofFailure,
  readPullRequestStates: ofFailure,
  readPullRequest: ofFailure,
  readHeadChecks: ofFailure,
  readJobLog: ofFailure,
};

const CI_JOBS: FailureJudges<GithubCiJobs> = {
  readHeadChecks: ofFailure,
  rerunFailedJobs: ofFailure,
};

const COMMENTS: FailureJudges<GithubComments> = {
  readPullRequest: ofFailure,
  readPullRequestHead: ofFailure,
  readContents: ofFailure,
};

const REVIEW_REPLIES: FailureJudges<GithubReviewReplies> = {
  readReplies: ofFailure,
  readRole: ofFailure,
};

const REACTIONS: FailureJudges<GithubReactions> = { addEyes: toldByPort };

const REPLIES: FailureJudges<GithubReplies> = {
  replyToThread: toldByPort,
  resolveThread: toldByPort,
  hideReview: toldByPort,
  commentOnPullRequest: toldByPort,
};

const ISSUES: FailureJudges<GithubIssues> = {
  readLabeledIssues: ofFailure,
  createLabel: ofFailure,
  readIssueStates: ofFailure,
  readIssueChanges: ofFailure,
  commentOnIssue: toldByPort,
  closeIssue: toldByPort,
};

const MERGE_CHECKS: FailureJudges<GithubMergeChecks> = {
  readMergeCheckStates: ofFailure,
  readDefaultBranchHead: ofFailure,
  readDefaultBranchCi: ofFailure,
};

const REVIEWS: FailureJudges<GithubReviews> = {
  readViewerLogin: ofFailure,
  readViewerReviews: ofFailure,
  readDiff: ofFailure,
  readDiffAt: ofFailure,
  createReview: toldByPort,
  readReviewComments: ofFailure,
  setStatus: toldByPort,
};

const REPOSITORY_CREATOR: FailureJudges<ExtensionRepositoryCreator> = {
  createPrivate: ofCreation,
};

const READER: FailureJudges<GithubReader> = {
  listPullRequests: ofFailure,
  readPullRequest: ofFailure,
  readPullRequestContent: ofFailure,
  readPullRequestAuthor: ofFailure,
  readPullRequestDiff: ofFailure,
  listIssues: ofFailure,
  readIssue: ofFailure,
};

/** gh の ports ごとの、失敗の種類の読み方。ports にメソッドを足すと、ここに足すまで型の検査が落ちる。 */
export const GH_FAILURE_JUDGES = {
  repositories: REPOSITORIES,
  login: LOGIN,
  ciExposure: CI_EXPOSURE,
  reviewPullRequests: REVIEW_PULL_REQUESTS,
  ciJobs: CI_JOBS,
  comments: COMMENTS,
  reviewReplies: REVIEW_REPLIES,
  reactions: REACTIONS,
  replies: REPLIES,
  issues: ISSUES,
  mergeChecks: MERGE_CHECKS,
  reviews: REVIEWS,
  repositoryCreator: REPOSITORY_CREATOR,
  reader: READER,
};

// 終わりを返さなかった理由の文。ほとんどが時間切れである。gh がなければ、着手の前のログインの確かめで止まっている。
const NOT_FINISHED = "could not run or did not finish";

// push の失敗の種類。git で送るので、gh の文としては読まない。
// 断られたこと(ブランチの保護など)は、文から確かに見分けられないので、git のほかの失敗と同じ `git_failed` にする。
function ofPush(answer: {
  readonly ok: boolean;
  readonly detail: string;
}): ReturnedFailure | undefined {
  if (answer.ok) return undefined;
  if (answer.detail.includes(NOT_FINISHED)) return "gh_timeout";
  return isGitNetworkFailure(answer.detail) ? "gh_network" : "git_failed";
}

// 失敗の理由の先頭に付く、コマンドの名前(`gh pr create failed: `)。行の先頭で見分ける文のために、外す。
const COMMAND_PREFIX = /^gh(?: [a-z]+)+ failed: /;

/**
 * PR を作る port の、失敗の種類の読み方を作る。
 *
 * 失敗の答えは、人が読む理由(`detail`)だけを持つ。種類を見分けるためだけに読み、残さない。
 * `findOpen`、`state`、`states` は、読めなかったことを答えから見分けられないので、実装が知らせる(`onUnread`)。
 *
 * @param envToken gh に環境変数のトークンを渡したか(`usesEnvToken`)。
 * @returns メソッドごとの読み方。
 */
export function pullRequestHostJudges(
  envToken: boolean,
): FailureJudges<PullRequestHost> {
  const ofDetail = (
    answer:
      { readonly ok: true } | { readonly ok: boolean; readonly detail: string },
  ): GhFailure | undefined => {
    if (answer.ok) return undefined;
    const { detail } = answer;
    if (detail.includes(NOT_FINISHED)) return "gh_timeout";
    if (isGitNetworkFailure(detail)) return "gh_network";
    return countedFailureOfText(detail.replace(COMMAND_PREFIX, ""), envToken);
  };
  return {
    push: ofPush,
    create: ofDetail,
    findOpen: () => undefined,
    rewriteBody: ofDetail,
    addLabel: ofDetail,
    commentWithFiles: ofDetail,
    close: ofDetail,
    state: () => undefined,
    states: () => undefined,
  };
}
