import type { ThreadResolve } from "@/server/domain/github-reply";

/** 解決を記録する、前の指摘1件。判断した再レビューと、前のレビューの報告の中での指摘の位置で決まる。 */
export type ThreadResolveKey = {
  /** 判断した再レビューの記録の ID。 */
  readonly reviewId: string;
  /** 前のレビューの報告の中での、指摘の位置。0 から数える。 */
  readonly findingIndex: number;
  /** 前のレビューの記録の ID。行を足すときに書く。 */
  readonly previousReviewId: string;
};

/** 解決する対象の、前の指摘のスレッド1件。 */
export type ReviewThreadResolveTarget = ThreadResolveKey & {
  /** 前のレビューが書いた、この指摘の行のコメントの ID(GraphQL のノードの ID)。スレッドの最初のコメントである。 */
  readonly commentNodeId: string;
  /** PR の ID(GraphQL のノードの ID)。 */
  readonly pullRequestId: string;
  /** PR のあるリポジトリの、GitHub が返した正式な表記(`owner/name`)と番号。 */
  readonly repository: string;
  readonly number: number;
  /** 再レビューを、あなたが送った時刻(送った状態になった時刻)。解決する期間は、ここから数える。 */
  readonly sentAt: Date;
  /** 人が「GitHub に投稿する」を頼んだ再レビューか。「レビューの投稿」が切れている間は、これだけを扱う。 */
  readonly requested: boolean;
  /** 解決の記録。まだ試していなければ null。 */
  readonly resolve: ThreadResolve | null;
};

/**
 * 再レビューが片づいたと判断した、前のレビューの指摘のスレッドを、解決した結果の記録の保存先。
 *
 * 記録は、解決を試して、結果が出たときに書く。結果が出るまでは、行を持たない。
 * 解決は、重ねても何も変わらないので、結果を書く前にサーバーが止まっても、次の回に試し直してよい。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。ただし、対象の読み出し(`listTargets`)は、その行の対象だけを外す。
 */
export interface ReviewThreadResolveStore {
  /**
   * 解決を試す対象を返す。
   *
   * 次をすべて満たす指摘だけを返す。
   * - 再レビューの報告が、前のレビューの結果を持ち、その結果が、片づいたと言っている(`settledPreviousFindings`)
   * - 再レビューが、GitHub に送った状態(`posted`)である。未送信の下書きは、あなたが送ったと読み戻すまで、含めない
   * - 前の指摘が、前のレビューの、行のコメントに結べている(`pull_request_review_comments.finding_index`)。前のレビューは、同じ PR のレビューである
   * - 作業項目が消されておらず、PR のリポジトリが、生きているプロダクトに登録されている
   * - 再レビューを送った時刻が、`sinceMs` 以降である
   * - 解決の記録がないか、解決できなかった(`failed`)記録である。試し直してよいかは、呼ぶ側が決める(`canRetryResolve`)
   *
   * 並びは、再レビューを送った古い順にする。行に正しくない値があれば、その再レビューの対象だけを外す。
   *
   * @param sinceMs この時刻(UTC のミリ秒)以降に送った再レビューだけを返す。
   * @param onInvalid 正しくない行のために外した再レビューの ID を受け取る関数。
   */
  listTargets(
    sinceMs: number,
    onInvalid: (reviewId: string) => void,
  ): readonly ReviewThreadResolveTarget[];

  /**
   * スレッドを解決しないと決めた結果を書く。GitHub が PR を返さない(見つからない、権限がない)とき。
   *
   * 解決の記録がないか、解決できなかった(`failed`)記録のときだけ書く。ほかの記録は、書き換えない。
   *
   * @param key 前の指摘。
   * @param reason 解決しなかった理由。
   * @param at 今の時刻。
   */
  skipResolve(
    key: ThreadResolveKey,
    reason: "pull_request_unreadable",
    at: Date,
  ): void;

  /**
   * スレッドが解決済みになったことを書く。解決した、解決済みだった、スレッドが消えていた。
   *
   * 解決の記録がないか、解決できなかった(`failed`)記録のときだけ書く。ほかの記録は、書き換えない。
   * ファクトリーが解決した(理由が null)記録の時刻は、そのスレッドの返信を数える境になる(`ReviewReplyStore.listTargets`)。
   *
   * @param key 前の指摘。
   * @param reason 解決済みだった(`already_resolved`)か、スレッドが消えていた(`thread_gone`)なら、その理由。ファクトリーが解決したなら null。
   * @param at 今の時刻。
   */
  completeResolve(
    key: ThreadResolveKey,
    reason: "already_resolved" | "thread_gone" | null,
    at: Date,
  ): void;

  /**
   * スレッドを解決できなかったことを書く。
   *
   * 回数は 1 足す。ただし、回数の上限に当たった(`rate_limited`)ときは、数えない。
   * 解決の記録がないか、解決できなかった(`failed`)記録のときだけ書く。ほかの記録は、書き換えない。
   *
   * @param key 前の指摘。
   * @param reason 失敗の種類。
   * @param at 今の時刻。
   */
  failResolve(
    key: ThreadResolveKey,
    reason: "rejected" | "rate_limited" | "unknown_outcome" | "unread_reply",
    at: Date,
  ): void;

  /**
   * スレッドの返信のうち、再レビューが読んでいないものを返す。人の返信が、読まれないまま、解決で埋もれないようにするために使う。
   *
   * 「読んだ」とは、返信の記録(`pull_request_review_replies`)が、数えた(`counted`)ものとして、再レビューの記録に結んである(`review_id`)ことである。
   * 結んだ再レビューは、判断した再レビュー(`reviewId`)か、それより前のレビューである。後のレビューに結んだ返信は、判断のときには読んでいない。
   * 記録がない返信と、数えたが、まだ結んでいない返信は、読んでいない。
   * 数えないと決めた(`ignored`)返信は、読んだものとして扱う。折りたたまれたか、書き込めない人が書いたかなどで、エージェントには渡さない返信なので、待っても、読まれない。
   * ただし、1回に届いた数が上限を超えたので、渡さなかった返信(`over_limit`)は、読んでいない。数えてよい人の返信が、渡されなかっただけである。
   * その返信は、見た返信として残り、再レビューには、後からも渡されない。そのため、期間を過ぎるまで待ち、その後は、スレッドを開いたままにして、人に任せる。
   * ファクトリーが書いた返信と、行のコメントは、人の返信でないので、含めない。
   *
   * @param reviewId 判断した再レビューの記録の ID。
   * @param replyIds 調べる返信の ID(GraphQL のノードの ID)。
   * @returns 読んでいない返信の ID。
   */
  findUnreadReplies(
    reviewId: string,
    replyIds: readonly string[],
  ): ReadonlySet<string>;

  /**
   * 作業項目の、再レビューの実行ごとの、解決の記録を返す。画面と CLI が、結果を出すために使う。
   *
   * 解決の記録を持つ再レビューの実行だけを返す。並びは、前のレビューの報告の中での、指摘の位置の順にする。
   * 行に正しくない値があれば、行の ID を付けた例外を投げる。
   *
   * @param workItemId 作業項目の ID。
   * @returns 実行の ID から、解決の記録の並びへの写し。
   */
  listByWorkItem(
    workItemId: string,
  ): ReadonlyMap<string, readonly ThreadResolve[]>;
}
