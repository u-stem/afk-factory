import type { ReturnedFailure } from "@/server/domain/internal-error";
import { countReturnedFailures } from "@/server/infrastructure/counted-port";
import { createGhCiExposure } from "@/server/infrastructure/gh/gh-ci-exposure";
import { createGhCiJobs } from "@/server/infrastructure/gh/gh-ci-jobs";
import { createGhComments } from "@/server/infrastructure/gh/gh-comments";
import { createGhIssues } from "@/server/infrastructure/gh/gh-issues";
import { createGhLogin } from "@/server/infrastructure/gh/gh-login";
import { createGhMergeChecks } from "@/server/infrastructure/gh/gh-merge-checks";
import { usesEnvToken } from "@/server/infrastructure/gh/gh-outcome";
import { createGhPullRequests } from "@/server/infrastructure/gh/gh-pull-requests";
import { createGhReader } from "@/server/infrastructure/gh/gh-reader";
import {
  createGhReactions,
  createGhReplies,
} from "@/server/infrastructure/gh/gh-replies";
import { createGhRepositories } from "@/server/infrastructure/gh/gh-repositories";
import { createGhRepositoryCreator } from "@/server/infrastructure/gh/gh-repository-creator";
import {
  GH_FAILURE_JUDGES,
  pullRequestHostJudges,
} from "@/server/infrastructure/gh/gh-returned-failures";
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
 * @param options.onFailure 値で返った失敗を、答え1つにつき1度渡す先。内部エラーの件数に使う。
 * @returns ports ごとの実装。どれも、失敗の答えを `onFailure` に渡す(`gh-returned-failures.ts`)。
 */
export function createGhAdapters(
  limits: GhLimits,
  options: {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly reposDir: string;
    readonly registry: ProcessRegistry;
    readonly log: (message: string) => void;
    readonly onFailure: (kind: ReturnedFailure) => void;
  },
) {
  const { env, reposDir, registry, log, onFailure } = options;
  return {
    repositories: countReturnedFailures(
      createGhRepositories({
        command: GH_COMMAND,
        registry,
        timeoutMs: limits.timeoutMs,
        listTimeoutMs: limits.list.timeoutMs,
        listPageCap: limits.list.pageCap,
      }),
      GH_FAILURE_JUDGES.repositories,
      onFailure,
    ),
    pullRequests: countReturnedFailures(
      createGhPullRequests({
        command: GH_COMMAND,
        reposDir,
        env,
        timeoutMs: limits.publishTimeoutMs,
        registry,
        log,
        onUnread: onFailure,
      }),
      pullRequestHostJudges(usesEnvToken(env)),
      onFailure,
    ),
    login: countReturnedFailures(
      createGhLogin({
        command: GH_COMMAND,
        env,
        timeoutMs: limits.loginTimeoutMs,
        registry,
        onUnread: onFailure,
      }),
      GH_FAILURE_JUDGES.login,
      onFailure,
    ),
    ciExposure: countReturnedFailures(
      createGhCiExposure({
        command: GH_COMMAND,
        registry,
        timeoutMs: limits.timeoutMs,
      }),
      GH_FAILURE_JUDGES.ciExposure,
      onFailure,
    ),
    // 見張りの中で、ラベルを付けた PR を読む。Issue と同じ上限を使う。
    reviewPullRequests: countReturnedFailures(
      createGhReviewPullRequests({
        command: GH_COMMAND,
        registry,
        timeoutMs: limits.issues.timeoutMs,
        pageCap: limits.issues.pageCap,
        maxStdoutBytes: limits.issues.maxStdoutBytes,
        log,
      }),
      GH_FAILURE_JUDGES.reviewPullRequests,
      onFailure,
    ),
    // 見張りの中で、CI が落ちた PR のチェックを読む。Issue と同じ上限を使う。
    ciJobs: countReturnedFailures(
      createGhCiJobs({
        command: GH_COMMAND,
        registry,
        timeoutMs: limits.issues.timeoutMs,
        maxStdoutBytes: limits.issues.maxStdoutBytes,
      }),
      GH_FAILURE_JUDGES.ciJobs,
      onFailure,
    ),
    // API の要求の中で、PR を1つ読む。時間だけは、`timeoutMs` に縮める。
    reviewPullRequestsForRequest: countReturnedFailures(
      createGhReviewPullRequests({
        command: GH_COMMAND,
        registry,
        timeoutMs: limits.timeoutMs,
        pageCap: limits.issues.pageCap,
        maxStdoutBytes: limits.issues.maxStdoutBytes,
        log,
      }),
      GH_FAILURE_JUDGES.reviewPullRequests,
      onFailure,
    ),
    comments: countReturnedFailures(
      createGhComments({
        command: GH_COMMAND,
        registry,
        timeoutMs: limits.comments.timeoutMs,
        pageCap: limits.comments.pageCap,
        maxStdoutBytes: limits.comments.maxStdoutBytes,
        log,
      }),
      GH_FAILURE_JUDGES.comments,
      onFailure,
    ),
    reviewReplies: countReturnedFailures(
      createGhReviewReplies({
        command: GH_COMMAND,
        registry,
        timeoutMs: limits.comments.timeoutMs,
        pageCap: limits.comments.pageCap,
        maxStdoutBytes: limits.comments.maxStdoutBytes,
        log,
      }),
      GH_FAILURE_JUDGES.reviewReplies,
      onFailure,
    ),
    reactions: countReturnedFailures(
      createGhReactions({
        command: GH_COMMAND,
        registry,
        timeoutMs: limits.replies.timeoutMs,
        maxStdoutBytes: limits.replies.maxStdoutBytes,
        log,
        onUnwritten: onFailure,
      }),
      GH_FAILURE_JUDGES.reactions,
      onFailure,
    ),
    replies: countReturnedFailures(
      createGhReplies({
        command: GH_COMMAND,
        registry,
        timeoutMs: limits.replies.timeoutMs,
        maxStdoutBytes: limits.replies.maxStdoutBytes,
        log,
        onUnwritten: onFailure,
      }),
      GH_FAILURE_JUDGES.replies,
      onFailure,
    ),
    issues: countReturnedFailures(
      createGhIssues({
        command: GH_COMMAND,
        registry,
        timeoutMs: limits.issues.timeoutMs,
        pageCap: limits.issues.pageCap,
        maxStdoutBytes: limits.issues.maxStdoutBytes,
        log,
        onUnwritten: onFailure,
      }),
      GH_FAILURE_JUDGES.issues,
      onFailure,
    ),
    mergeChecks: countReturnedFailures(
      createGhMergeChecks({
        command: GH_COMMAND,
        registry,
        timeoutMs: limits.issues.timeoutMs,
        maxStdoutBytes: limits.issues.maxStdoutBytes,
      }),
      GH_FAILURE_JUDGES.mergeChecks,
      onFailure,
    ),
    reviews: countReturnedFailures(
      createGhReviews({
        command: GH_COMMAND,
        registry,
        timeoutMs: limits.reviews.timeoutMs,
        pageCap: limits.reviews.pageCap,
        maxStdoutBytes: limits.reviews.maxStdoutBytes,
        log,
        onUnwritten: onFailure,
      }),
      GH_FAILURE_JUDGES.reviews,
      onFailure,
    ),
    repositoryCreator: countReturnedFailures(
      createGhRepositoryCreator({
        command: GH_COMMAND,
        registry,
        env,
        timeoutMs: limits.create.timeoutMs,
        maxStdoutBytes: limits.create.maxStdoutBytes,
        onUnwritten: onFailure,
      }),
      GH_FAILURE_JUDGES.repositoryCreator,
      onFailure,
    ),
    reader: countReturnedFailures(
      createGhReader({
        command: GH_COMMAND,
        registry,
        timeoutMs: limits.reader.timeoutMs,
        maxStdoutBytes: limits.reader.maxStdoutBytes,
        log,
      }),
      GH_FAILURE_JUDGES.reader,
      onFailure,
    ),
  };
}
