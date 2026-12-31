import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { CiJobStep } from "@/server/domain/ci-job-log";
import type { HeadChecks } from "@/server/domain/commit-checks";
import type { LabeledEvent } from "@/server/domain/issue-intake";
import type {
  GithubPullRequest,
  PullRequestState,
  UnreadablePullRequest,
} from "@/server/domain/pull-request-intake";

/**
 * 1つのリポジトリで、1つのラベルが付いた、開いている PR の読み出し結果。
 *
 * `pullRequests` は、新しく更新した順に並べる。ラベルを付けると更新日時が進むので、付けたばかりの PR が先に来る。
 * `truncated` は、ページの数の上限に達して、読み切らずに止めたこと。
 */
export type LabeledPullRequests = {
  /** ログインしているユーザーの ID(GraphQL のノードの ID)。 */
  readonly viewerId: string;
  /** リポジトリの、GitHub が返した ID と正式な表記。 */
  readonly repository: {
    readonly id: string;
    readonly fullName: string;
  };
  /** リポジトリに、探した名前のラベルがあるか。大文字と小文字は、区別して探す。 */
  readonly labelExists: boolean;
  readonly pullRequests: readonly (GithubPullRequest | UnreadablePullRequest)[];
  readonly truncated: boolean;
};

/**
 * 着手の準備で読み直した、PR の今の姿。
 *
 * レビューの方式(`readOnlyReasonOf`)と、レビューする先頭のコミットは、足したときの記録ではなく、この読み直しで決める。
 */
export type PullRequestSnapshot = {
  /** ログインしているユーザーの ID(GraphQL のノードの ID)。 */
  readonly viewerId: string;
  /** ログインしているユーザーの GitHub のログイン名。コードを動かすレビューで、エージェントが読む会話を、このユーザーが書いたものだけにするために使う。 */
  readonly viewerLogin: string;
  /** PR の ID(GraphQL のノードの ID)。 */
  readonly id: string;
  readonly state: PullRequestState;
  /** PR を書いた人のユーザーの ID。ユーザーでない(Bot、消えたユーザーなど)ときは null。 */
  readonly authorId: string | null;
  /** PR が、フォークから出されたものか。 */
  readonly isCrossRepository: boolean;
  /** PR の先頭のコミット。 */
  readonly headSha: string;
  /** PR の取り込み先のブランチの名前。GitHub が返さなかったときは null。変更の要約の範囲を決めることと、先頭が動いた後のレビューの投稿で、レビューした版の差分を比べることに使う。レビューの判断には使わない。 */
  readonly baseRefName: string | null;
  /** PR があるリポジトリの、GitHub が返した ID(GraphQL のノードの ID)。 */
  readonly repositoryId: string;
  /** PR があるリポジトリの、GitHub が返した正式な表記(`owner/name`)。投稿は、記録した名前と同じときだけ書く。リポジトリが、名前を変えたか、作り直されたときに、別の場所へ書かないため。 */
  readonly repositoryName: string;
  /** PR の本文を最後に編集したのが、ログインしているユーザー以外か。編集がなければ false。最後の編集だけを見る。 */
  readonly bodyEditedByOther: boolean;
  /** PR のタイトルを最後に変えたのが、ログインしているユーザー以外か。変えた出来事がなければ false。最後の変更だけを見る。 */
  readonly titleEditedByOther: boolean;
  /** PR に付いているラベルの名前。 */
  readonly labels: readonly string[];
  /** ラベルを付けた出来事。古い順に並べる。コードを動かす前に、ラベルが今も付いているかを確かめる(`judgePullRequestTrust`)。 */
  readonly events: readonly LabeledEvent[];
};

/** GitHub Actions のジョブ1つの、ステップとログ。 */
export type GithubJobLog = {
  /** ステップの結論と時刻。読めなければ空。 */
  readonly steps: readonly CiJobStep[];
  /** ログの全体。端末の色などの指定は、行ごとに除いてある。行の中で閉じていない指定は、始まりの文字だけを除き、後ろの文を残す。行頭の時刻と、見えない文字は残る。信頼しない文である。 */
  readonly text: string;
};

/**
 * GitHub の、レビューする PR を読む。
 *
 * 認証は外の道具(`gh`)に任せる。どの操作も例外は投げず、できなければ失敗の種類を返す。
 * 読むだけである。GitHub には何も書かない(ラベルを作る操作は、Issue の ports にある)。
 */
export interface GithubReviewPullRequests {
  /**
   * リポジトリの、ラベルが付いた開いている PR を読む。
   *
   * 検索の索引ではなく、リポジトリの PR の一覧から読む。索引の遅れで、付けたばかりのラベルを見落とさないため。
   * 1つの問い合わせの答えが、確かめる材料と、足す行き先と、同意した先頭のコミットの元になる。確かめた後に読み直さない。
   *
   * @param fullName リポジトリの正式な表記(`owner/name`)。
   * @param label ラベルの名前。
   * @returns 読めた PR。リポジトリが読めない(見つからない、権限がない)ときは null。
   */
  readLabeledPullRequests(
    fullName: string,
    label: string,
  ): Promise<GithubAnswer<LabeledPullRequests | null>>;

  /**
   * PR の状態(開いているか、閉じたか、マージしたか)を、ID で読む。
   *
   * 引けなかった PR(消えた、権限がない、GitHub に断られた)と、PR でないものと、知らない状態は、答えに入れない。
   * 入れない PR は、状態が分からないものとして、呼ぶ側が何も変えない。
   * 多くの ID は、一定の数ずつ分けて問い合わせる。1つでも問い合わせられなければ、全体を失敗にする。
   *
   * @param ids PR の ID(GraphQL のノードの ID)。
   * @returns ID から状態への写し。
   */
  readPullRequestStates(
    ids: readonly string[],
  ): Promise<GithubAnswer<ReadonlyMap<string, PullRequestState>>>;

  /**
   * PR 1つの今の姿を、ID で読む。
   *
   * GitHub に断られたときは、null ではなく失敗を返す。null なら指摘の受け渡しなどをやめ、失敗なら後で読み直す呼ぶ側があるため。
   *
   * @param id PR の ID(GraphQL のノードの ID)。
   * @returns 読めた PR の姿。引けなかった(消えた、権限がない、PR でない)ときは null。
   */
  readPullRequest(
    id: string,
  ): Promise<GithubAnswer<PullRequestSnapshot | null>>;

  /**
   * PR の先頭のコミットのチェック(CI のジョブ)の結果を、PR の ID で読む。
   *
   * チェックの名前と結果は、先頭の100件まで読む。超えた分は、件数だけを返す。
   * チェックが1つも報告されていないコミットは、チェックの並びが空の答えになる。
   * ジョブの情報だけを GitHub に断られたときは、チェックの名前と結果を返し、チェックの実行に印(`jobRefused`)を付ける。
   * チェックも断られたときは、失敗を返す。チェックがないことと分けるため。
   *
   * @param id PR の ID(GraphQL のノードの ID)。
   * @returns 読めたチェック。引けなかった(消えた、権限がない、PR でない、コミットがない)ときは null。
   */
  readHeadChecks(id: string): Promise<GithubAnswer<HeadChecks | null>>;

  /**
   * GitHub Actions のジョブ1つの、ステップとログを読む。
   *
   * 実行の全体が終わっていなくても、ジョブが終わっていれば読める。
   *
   * @param repository ジョブがあるリポジトリの正式な表記(`owner/name`)。
   * @param jobId ジョブの ID(`CheckJob` の `id`)。
   * @returns 読めたログ。GitHub に断られた(権限がない、期限切れ、ログがないなど)ときは null。大きすぎるログは、失敗である。
   */
  readJobLog(
    repository: string,
    jobId: number,
  ): Promise<GithubAnswer<GithubJobLog | null>>;
}
