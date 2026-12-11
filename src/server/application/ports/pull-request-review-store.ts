import type {
  ReviewMode,
  ReviewTrigger,
} from "@/server/domain/pull-request-review";

/** レビューの実行が、コードを動かしたか、動かさなかったかの事実。報告に書く。 */
export type ReviewExecution = {
  /** コードを動かして確かめ始めたか。 */
  readonly executed: boolean;
  /** コードを動かすつもりだったが、動かさなかった理由。動かさなかったことがなければ null。 */
  readonly stopReason: string | null;
};

/** レビューの実行1回の記録。 */
export type PullRequestReviewRecord = ReviewExecution & {
  readonly id: string;
  /** レビューした PR の ID(GraphQL のノードの ID)。 */
  readonly pullRequestId: string;
  readonly runId: string;
  /** レビューした PR の先頭のコミット。 */
  readonly headSha: string;
  /** 準備のときに読んだ、ログインしているユーザーの GitHub のログイン名。 */
  readonly viewerLogin: string;
  /** 指示と拡張を読んだ、既定のブランチの先頭のコミット。 */
  readonly configSha: string;
  readonly mode: ReviewMode;
  readonly trigger: ReviewTrigger;
  readonly createdAt: Date;
};

/**
 * レビューの実行ごとの記録の保存先。
 *
 * 実行1回につき、1行までである。
 */
export interface PullRequestReviewStore {
  /**
   * 実行の記録を書く。コードは、まだ動かしていないことにする。
   *
   * 同じ実行の記録があれば、新しい値に書き換える。準備の途中で止まった実行が、準備からやり直すときに、PR の先頭が進んでいることがあるため。
   *
   * @param review 書く記録。
   */
  record(review: Omit<PullRequestReviewRecord, keyof ReviewExecution>): void;

  /**
   * 実行の記録を返す。
   *
   * 値の方式が正しくなければ、実行の ID を付けた例外を投げる。
   *
   * @param runId 実行の ID。
   * @returns 記録。なければ undefined。
   */
  findByRunId(runId: string): PullRequestReviewRecord | undefined;

  /**
   * コードを動かしたか、動かさなかった理由を、実行の記録に書く。
   *
   * 一時停止から再開した実行が、報告に書く事実を読み直すために使う。
   *
   * @param runId 実行の ID。
   * @param execution 書く事実。
   */
  settle(runId: string, execution: ReviewExecution): void;
}
