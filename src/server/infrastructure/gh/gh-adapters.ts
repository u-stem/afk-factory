import { createGhCiExposure } from "@/server/infrastructure/gh/gh-ci-exposure";
import { createGhCiJobs } from "@/server/infrastructure/gh/gh-ci-jobs";
import { createGhComments } from "@/server/infrastructure/gh/gh-comments";
import { createGhIssues } from "@/server/infrastructure/gh/gh-issues";
import { createGhLogin } from "@/server/infrastructure/gh/gh-login";
import { createGhMergeChecks } from "@/server/infrastructure/gh/gh-merge-checks";
import { createGhPullRequests } from "@/server/infrastructure/gh/gh-pull-requests";
import { createGhReader } from "@/server/infrastructure/gh/gh-reader";
import {
  createGhReactions,
  createGhReplies,
} from "@/server/infrastructure/gh/gh-replies";
import { createGhRepositories } from "@/server/infrastructure/gh/gh-repositories";
import { createGhRepositoryCreator } from "@/server/infrastructure/gh/gh-repository-creator";
import { createGhReviewPullRequests } from "@/server/infrastructure/gh/gh-review-pull-requests";
import { createGhReviewReplies } from "@/server/infrastructure/gh/gh-review-replies";
import { createGhReviews } from "@/server/infrastructure/gh/gh-reviews";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";

// gh の実行ファイルの名前。どの gh の ports も、同じものを動かす。
const GH_COMMAND = "gh";

/** 1回の gh の呼び出しを諦めるまでの時間と、読む大きさの上限。 */
export type GhLimits = {
  /** API の要求の中で、gh に1回問い合わせるのを諦めるまでの時間(ミリ秒)。 */
  readonly timeoutMs: number;
  /** 着手の前に、gh のログインを確かめるのを諦めるまでの時間(ミリ秒)。 */
  readonly loginTimeoutMs: number;
  /** PR の作成や状態の読み出しで、git の push と gh のコマンドを1つ諦めるまでの時間(ミリ秒)。 */
  readonly publishTimeoutMs: number;
  /** 拡張リポジトリを新しく作る gh。 */
  readonly create: {
    readonly timeoutMs: number;
    readonly maxStdoutBytes: number;
  };
  /** 登録の候補の一覧を読む gh。`timeoutMs` は、すべてのページを合わせた長さ。 */
  readonly list: {
    readonly timeoutMs: number;
    readonly pageCap: number;
  };
  /** PR のコメントの印を読む gh。 */
  readonly comments: {
    readonly timeoutMs: number;
    readonly pageCap: number;
    readonly maxStdoutBytes: number;
  };
  /** ラベルを付けた Issue と PR を読む gh。マージのコミットの CI を読む gh も、同じ上限を使う。 */
  readonly issues: {
    readonly timeoutMs: number;
    readonly pageCap: number;
    readonly maxStdoutBytes: number;
  };
  /** エージェントの道具が、PR と Issue を読む gh。 */
  readonly reader: {
    readonly timeoutMs: number;
    readonly maxStdoutBytes: number;
  };
  /** GitHub に返信とリアクションを書く gh。 */
  readonly replies: {
    readonly timeoutMs: number;
    readonly maxStdoutBytes: number;
  };
  /** GitHub にレビューを書く gh と、書く前に読む gh。 */
  readonly reviews: {
    readonly timeoutMs: number;
    readonly pageCap: number;
    readonly maxStdoutBytes: number;
  };
};

/**
 * gh で GitHub と話す ports を、すべて作る。
 *
 * gh の名前と、ports ごとの時間と大きさの上限を、ここで1か所に決める。
 * 呼ぶ側は、どの ports がどの上限を受けるかを、書き写さない。
 *
 * @param limits 時間と大きさの上限。
 * @param options.env gh を動かすときの環境変数。
 * @param options.reposDir 複製を置くフォルダ。PR を作る git が使う。
 * @param options.registry 子のプロセスの登録先。止めるときに、まとめて止めるため。
 *   どの gh の ports も、動かす gh を登録する。更新の前の確かめ(`inFlight`)が、動いている gh を数えるため。
 * @param options.log 上限で止めたことなど、1行の記録の出し先。
 * @returns ports ごとの実装。
 */
export function createGhAdapters(
  limits: GhLimits,
  options: {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly reposDir: string;
    readonly registry: ProcessRegistry;
    readonly log: (message: string) => void;
  },
) {
  const { env, reposDir, registry, log } = options;
  return {
    repositories: createGhRepositories({
      command: GH_COMMAND,
      registry,
      timeoutMs: limits.timeoutMs,
      listTimeoutMs: limits.list.timeoutMs,
      listPageCap: limits.list.pageCap,
    }),
    pullRequests: createGhPullRequests({
      command: GH_COMMAND,
      reposDir,
      env,
      timeoutMs: limits.publishTimeoutMs,
      registry,
      log,
    }),
    login: createGhLogin({
      command: GH_COMMAND,
      env,
      timeoutMs: limits.loginTimeoutMs,
      registry,
    }),
    ciExposure: createGhCiExposure({
      command: GH_COMMAND,
      registry,
      timeoutMs: limits.timeoutMs,
    }),
    // 見張りの中で、ラベルを付けた PR を読む。Issue と同じ上限を使う。
    reviewPullRequests: createGhReviewPullRequests({
      command: GH_COMMAND,
      registry,
      timeoutMs: limits.issues.timeoutMs,
      pageCap: limits.issues.pageCap,
      maxStdoutBytes: limits.issues.maxStdoutBytes,
      log,
    }),
    // 見張りの中で、CI が落ちた PR のチェックを読む。Issue と同じ上限を使う。
    ciJobs: createGhCiJobs({
      command: GH_COMMAND,
      registry,
      timeoutMs: limits.issues.timeoutMs,
      maxStdoutBytes: limits.issues.maxStdoutBytes,
    }),
    // API の要求の中で、PR を1つ読む。時間だけは、`timeoutMs` に縮める。
    reviewPullRequestsForRequest: createGhReviewPullRequests({
      command: GH_COMMAND,
      registry,
      timeoutMs: limits.timeoutMs,
      pageCap: limits.issues.pageCap,
      maxStdoutBytes: limits.issues.maxStdoutBytes,
      log,
    }),
    comments: createGhComments({
      command: GH_COMMAND,
      registry,
      timeoutMs: limits.comments.timeoutMs,
      pageCap: limits.comments.pageCap,
      maxStdoutBytes: limits.comments.maxStdoutBytes,
      log,
    }),
    reviewReplies: createGhReviewReplies({
      command: GH_COMMAND,
      registry,
      timeoutMs: limits.comments.timeoutMs,
      pageCap: limits.comments.pageCap,
      maxStdoutBytes: limits.comments.maxStdoutBytes,
      log,
    }),
    reactions: createGhReactions({
      command: GH_COMMAND,
      registry,
      timeoutMs: limits.replies.timeoutMs,
      maxStdoutBytes: limits.replies.maxStdoutBytes,
      log,
    }),
    replies: createGhReplies({
      command: GH_COMMAND,
      registry,
      timeoutMs: limits.replies.timeoutMs,
      maxStdoutBytes: limits.replies.maxStdoutBytes,
      log,
    }),
    issues: createGhIssues({
      command: GH_COMMAND,
      registry,
      timeoutMs: limits.issues.timeoutMs,
      pageCap: limits.issues.pageCap,
      maxStdoutBytes: limits.issues.maxStdoutBytes,
      log,
    }),
    mergeChecks: createGhMergeChecks({
      command: GH_COMMAND,
      registry,
      timeoutMs: limits.issues.timeoutMs,
      maxStdoutBytes: limits.issues.maxStdoutBytes,
    }),
    reviews: createGhReviews({
      command: GH_COMMAND,
      registry,
      timeoutMs: limits.reviews.timeoutMs,
      pageCap: limits.reviews.pageCap,
      maxStdoutBytes: limits.reviews.maxStdoutBytes,
      log,
    }),
    repositoryCreator: createGhRepositoryCreator({
      command: GH_COMMAND,
      registry,
      env,
      timeoutMs: limits.create.timeoutMs,
      maxStdoutBytes: limits.create.maxStdoutBytes,
    }),
    reader: createGhReader({
      command: GH_COMMAND,
      registry,
      timeoutMs: limits.reader.timeoutMs,
      maxStdoutBytes: limits.reader.maxStdoutBytes,
      log,
    }),
  };
}
