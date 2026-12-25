// 本物のアダプターを、読む操作だけを持つ型で作る。
// 書く操作は、型にないので、読み出しの並び(`plan.ts`)からは呼べない。
// gh を通る書き込みは、呼べたとしても、中継ぎ(`guard.ts`)が断る。

import { tmpdir } from "node:os";
import { join } from "node:path";

import type { GithubCiJobs } from "@/server/application/ports/github-ci-jobs";
import type { GithubIssues } from "@/server/application/ports/github-issues";
import type { GithubReviews } from "@/server/application/ports/github-reviews";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import { createGhCiExposure } from "@/server/infrastructure/gh/gh-ci-exposure";
import { createGhCiJobs } from "@/server/infrastructure/gh/gh-ci-jobs";
import { createGhComments } from "@/server/infrastructure/gh/gh-comments";
import { GH_PINNED_ENV, ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import { createGhIssues } from "@/server/infrastructure/gh/gh-issues";
import { createGhLogin } from "@/server/infrastructure/gh/gh-login";
import { createGhMergeChecks } from "@/server/infrastructure/gh/gh-merge-checks";
import { createGhPullRequests } from "@/server/infrastructure/gh/gh-pull-requests";
import { createGhReader } from "@/server/infrastructure/gh/gh-reader";
import { createGhRepositories } from "@/server/infrastructure/gh/gh-repositories";
import { createGhReviewPullRequests } from "@/server/infrastructure/gh/gh-review-pull-requests";
import { createGhReviewReplies } from "@/server/infrastructure/gh/gh-review-replies";
import { createGhReviews } from "@/server/infrastructure/gh/gh-reviews";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// 本番より長めの時間と、同じ桁の大きさの上限にする。一覧は、形を見るのに足りるだけを読む。
const LIMITS = {
  timeoutMs: 60_000,
  pageCap: 1,
  maxStdoutBytes: 16_000_000,
} as const;

/**
 * 読む操作だけを持つアダプターを作る。
 *
 * @param options `command` は gh の代わりに動かすコマンド(中継ぎ)。`workDir` は、使い捨てのフォルダ。
 *   `registry` は、動いている gh の登録先。中断されたときに、まとめて止める。`log` は、アダプターの知らせの出し先。
 */
export function createReadAdapters(options: {
  readonly command: string;
  readonly workDir: string;
  readonly registry: ProcessRegistry;
  readonly log: (message: string) => void;
}) {
  const { registry } = options;
  const shared = {
    command: options.command,
    registry,
    ...LIMITS,
    log: options.log,
  };
  const comments = createGhComments(shared);
  // 書く操作を持つ ports は、読む操作だけの型にして渡す。
  const issues: Pick<
    GithubIssues,
    "readLabeledIssues" | "readIssueStates" | "readIssueChanges"
  > = createGhIssues(shared);
  const reviews: Pick<
    GithubReviews,
    | "readViewerLogin"
    | "readViewerReviews"
    | "readDiff"
    | "readDiffAt"
    | "readReviewComments"
  > = createGhReviews(shared);
  const replies = createGhReviewReplies(shared);
  const reader = createGhReader(shared);
  const mergeChecks = createGhMergeChecks(shared);
  const ciJobs: Pick<GithubCiJobs, "readHeadChecks"> = createGhCiJobs(shared);
  const reviewPullRequests = createGhReviewPullRequests(shared);
  const repositories = createGhRepositories({
    ...shared,
    listTimeoutMs: LIMITS.timeoutMs,
    listPageCap: LIMITS.pageCap,
  });
  const pullRequests: Pick<PullRequestHost, "state" | "states" | "findOpen"> =
    createGhPullRequests({
      command: options.command,
      env: process.env,
      timeoutMs: LIMITS.timeoutMs,
      reposDir: options.workDir,
      registry,
      // push は git なので、中継ぎを通らない。呼べない型にした上で、行き先も、ない場所にする。
      pushUrl: () => join(options.workDir, "no-push"),
    });
  return {
    // アダプターを通さずに流す。アダプターが中身を読まない呼び出しに使う。
    direct: (args: readonly string[]) =>
      runCommandResult([options.command, ...args], {
        cwd: tmpdir(),
        env: childEnv(process.env, {
          ...ghLoginEnv(process.env),
          ...GH_PINNED_ENV,
        }),
        timeoutMs: LIMITS.timeoutMs,
        maxStdoutBytes: LIMITS.maxStdoutBytes,
        registry,
      }),
    login: createGhLogin({
      command: options.command,
      env: process.env,
      timeoutMs: LIMITS.timeoutMs,
      registry,
    }),
    ciExposure: createGhCiExposure(shared),
    repositories,
    reader,
    comments,
    mergeChecks,
    ciJobs,
    reviewPullRequests,
    issues,
    reviews,
    replies,
    pullRequests,
  };
}

/** 読む操作だけを持つアダプター。 */
export type ReadAdapters = ReturnType<typeof createReadAdapters>;
