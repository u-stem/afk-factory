import type { ChangeRequestReplyKind } from "@/server/domain/change-request";
import type { GithubCommentKind } from "@/server/domain/github-comment";
import type {
  ReplyPost,
  ReplyPostReason,
  ThreadResolve,
} from "@/server/domain/github-reply";
import type { ReviewFinding } from "@/server/domain/pull-request-review";

/**
 * 投稿の対象。依頼の中身への返信か、依頼ごとの知らせ。
 *
 * `entryId` が null なら、実行が失敗か中止で終わったときの、PR への1つの知らせである。
 */
export type PostTarget = {
  readonly requestId: string;
  readonly entryId: string | null;
};

/**
 * 投稿の候補になる、GitHub から受け取った中身。
 *
 * 画面と CLI で打った中身(`screen`)は、候補にならない。保存先が、種別と GitHub の ID で絞る。
 */
export type PostableEntry = {
  readonly id: string;
  readonly kind: GithubCommentKind;
  /** コメントの整数の ID。 */
  readonly databaseId: number;
  /** レビューのコメントが属するスレッドの ID。ほかの種別は null。 */
  readonly threadNodeId: string | null;
  /** 修正の実行の答え。まだ答えていなければ null。 */
  readonly reply: {
    readonly kind: ChangeRequestReplyKind;
    readonly body: string;
  } | null;
  /** 投稿の記録。まだ何も書いていなければ null。 */
  readonly post: ReplyPost | null;
};

/**
 * 投稿の候補になる、ファクトリーのレビューの指摘(`review_finding`)。
 *
 * 行のコメントになった指摘だけを返す。PR 全体への指摘と、本文に書いた指摘は、スレッドを持たないので、返さない(`PostableBodyFinding`)。
 * レビューの投稿が、GitHub に書いた行のコメントを読み戻し終えていないときも、返さない。
 */
export type PostableFinding = {
  readonly id: string;
  /**
   * 指摘が書かれた、ファクトリーの行のコメントの ID(GraphQL のノードの ID)。
   * 結べなければ null。行のコメントの ID を持たない前のレビューと、結べなかったコメントである。
   */
  readonly commentNodeId: string | null;
  /**
   * 指摘を書いたレビューを、人が「GitHub に投稿する」と頼んで書いたか。
   * 頼んだレビューの指摘には、「レビューの投稿」が切れていても、返信する。
   */
  readonly reviewPostRequested: boolean;
  /** 修正の実行の答え。まだ答えていなければ null。 */
  readonly reply: {
    readonly kind: ChangeRequestReplyKind;
    readonly body: string;
  } | null;
  /** 返信の投稿の記録。まだ何も書いていなければ null。 */
  readonly post: ReplyPost | null;
  /** スレッドを解決した結果の記録。まだ何も書いていなければ null。 */
  readonly resolve: ThreadResolve | null;
};

/**
 * 投稿の候補になる、レビューの本文に書いた、ファクトリーのレビューの指摘(`review_finding`)。
 *
 * PR 全体への指摘と、行のコメントにできずに本文に書いた指摘である。スレッドを持たないので、返信は、PR の会話に1つにまとめて書く。
 * 書いたレビューが、送った(`posted`)ものだけを返す。レビューを書いていないか、下書きのときは、返さない。
 */
export type PostableBodyFinding = {
  readonly id: string;
  /** 指摘を書いたレビューの実行。同じレビューの指摘は、1つのコメントにまとめる。 */
  readonly reviewRunId: string;
  /** レビュー報告の中での指摘の位置。0 から数える。まとめるときの並びに使う。 */
  readonly findingIndex: number;
  readonly label: ReviewFinding["label"];
  /** 題。エージェントが書いたままの文で、書く文にする前のもの。 */
  readonly title: string;
  /**
   * 書いたレビューの整数の ID。リンクを作る(`replyLink`)ために使う。
   * 記録にないときは null。
   */
  readonly reviewDatabaseId: number | null;
  /**
   * 指摘を書いたレビューを、人が「GitHub に投稿する」と頼んで書いたか。
   * 頼んだレビューの指摘には、「レビューの投稿」が切れていても、返信する。
   */
  readonly reviewPostRequested: boolean;
  /** 修正の実行の答え。まだ答えていなければ null。 */
  readonly reply: {
    readonly kind: ChangeRequestReplyKind;
    readonly body: string;
  } | null;
  /** 返信の投稿の記録。まだ何も書いていなければ null。 */
  readonly post: ReplyPost | null;
};

/** 実行が終わった、GitHub のコメントかレビューの指摘を含む依頼。 */
export type PostableRequest = {
  readonly requestId: string;
  readonly workItemId: string;
  /** PR を作った実行。 */
  readonly originRunId: string;
  /** 依頼で始めた修正の実行。 */
  readonly runId: string;
  /** 修正の実行の結果。 */
  readonly result: "succeeded" | "failed" | "canceled";
  /** 実行が返信する、PR のリポジトリの正式な表記。 */
  readonly repository: string;
  readonly prNumber: number;
  /** 修正の実行が push したコミット。push していなければ null。 */
  readonly pushedSha: string | null;
  /** GitHub から受け取った中身。並び順に。 */
  readonly entries: readonly PostableEntry[];
  /** レビューの指摘の中身。並び順に。 */
  readonly findings: readonly PostableFinding[];
  /** レビューの本文に書いた、レビューの指摘の中身。並び順に。 */
  readonly bodyFindings: readonly PostableBodyFinding[];
  /** 依頼ごとの知らせの記録。まだ何も書いていなければ null。 */
  readonly notice: ReplyPost | null;
};

/** 投稿の記録1行。画面が、中身と依頼に結ぶ。 */
export type RecordedPost = {
  readonly requestId: string;
  /** 返信した中身。依頼ごとの知らせなら null。 */
  readonly entryId: string | null;
  readonly post: ReplyPost;
  /** スレッドを解決した結果。解決を試していなければ、依頼ごとの知らせと同じく null。 */
  readonly resolve: ThreadResolve | null;
};

/** 返信を止めた依頼。人の出番になる。 */
export type HeldRequest = {
  /** 依頼で始めた修正の実行。 */
  readonly runId: string;
  readonly workItemId: string;
};

/** `complete` に渡す、投稿できた結果。 */
type PostedComment = {
  /** 投稿したコメントの ID(GraphQL のノードの ID)。 */
  readonly nodeId: string;
  /** 記録に残してよい URL(`trustedCommentUrl`)。残せなければ null。 */
  readonly url: string | null;
  /** 投稿したコメントの種別。受け取り記録に書く。 */
  readonly kind: GithubCommentKind;
  /** コメントがある PR を作った実行。受け取り記録に書く。 */
  readonly originRunId: string;
};

/**
 * GitHub への返信の投稿の記録の保存先。
 *
 * 投稿は、1回までにする。`begin` が、GitHub を呼ぶ前に、呼ぶ権利を1つのトランザクションで取る。
 * 呼んだ結果が分からないものは、`posting` のまま残るか、`fail` で分からなかったと書く。どちらも、`begin` は二度と許さない。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。ただし、投稿の候補の読み出し(`listPostable`)は、その行の依頼だけを外す。
 */
export interface ReplyPostStore {
  /**
   * 返信の投稿を初めて動かした時刻を返す。まだ書いていなければ、`now` を書いて返す。
   *
   * 一度書いた時刻は変えない。この時刻より前に終わった実行の返信は、投稿しない。
   *
   * @param now 今の時刻。
   */
  enabledAt(now: Date): Date;

  /**
   * 投稿の候補の依頼を返す。
   *
   * 次をすべて満たす依頼だけを返す。
   * - 実行を始めていて、その実行が `sinceMs` 以降に、成功、失敗、中止のどれかで終わった
   * - 作業項目が消えておらず、実行が PR を持つ
   * - GitHub のコメントから受け取った中身か、スレッドを持つレビューの指摘(`PostableFinding`)か、レビューの本文に書いた指摘(`PostableBodyFinding`)を、1つ以上持つ
   *
   * 中身は、種別が GitHub のコメントで、GitHub の ID を持つものだけを返す。画面と CLI で打った中身は返さない。
   * 並びは、実行が終わった古い順にする。
   * 依頼の中身か投稿の記録に、正しくない行(知らない状態、知らない理由、片方だけの答え)があれば、その依頼だけを外す。
   * ほかの依頼は、返す。
   *
   * @param sinceMs この時刻(UTC のミリ秒)より前に終わった実行は、返さない。呼ぶ側が、初めて動かした時刻と、投稿する期間の始まりの、遅い方を渡す。
   * @param onInvalid 正しくない行のために外した依頼の ID を受け取る関数。
   */
  listPostable(
    sinceMs: number,
    onInvalid: (requestId: string) => void,
  ): readonly PostableRequest[];

  /**
   * 投稿を始める印を書き、GitHub を呼ぶ権利を取る。
   *
   * 確かめと書き込みは、1つのトランザクションで行う。
   * - 記録がなければ、`posting` の行を足す。呼ぶ回数は 1
   * - 確かに書かれていない(`rejected`、`rate_limited`)記録を、試し直してよいとき(`canRetryPost`)は、`posting` に戻し、回数を 1 足す
   * - それ以外は、何も書かない
   *
   * @param target 投稿の対象。
   * @param id 行を足すときの ID。
   * @param at 今の時刻。
   * @returns 権利を取れたら true。記録があるか、試し直せなければ false。
   */
  begin(target: PostTarget, id: string, at: Date): boolean;

  /**
   * 1つのコメントにまとめる複数の対象の、投稿を始める印を、すべて書く。1つのトランザクションで行う。
   *
   * 1つでも、権利を取れない(`begin` が false を返す)対象があれば、何も書かない。
   * 取れるなら、すべての対象に、`begin` と同じ印を書く。
   *
   * @param starts 対象と、行を足すときの ID。
   * @param at 今の時刻。
   * @returns すべての権利を取れたら true。1つでも取れなければ false。
   */
  beginAll(
    starts: readonly { readonly target: PostTarget; readonly id: string }[],
    at: Date,
  ): boolean;

  /**
   * GitHub を呼ばずに決めた結果を書く。止めたか、投稿しなかった。
   *
   * 記録がないか、確かに書かれていない(`rejected`、`rate_limited`)記録のときだけ書く。
   *
   * @param target 投稿の対象。
   * @param result 状態と理由。
   * @param id 行を足すときの ID。
   * @param at 今の時刻。
   * @returns 書けたら true。
   */
  settle(
    target: PostTarget,
    result: {
      readonly state: "held" | "skipped";
      readonly reason: ReplyPostReason;
    },
    id: string,
    at: Date,
  ): boolean;

  /**
   * 投稿できたことを書く。
   *
   * 記録の更新と、受け取り記録(`github_comments`)への `factory_posted` の行を、1つのトランザクションで書く。
   * 受け取りが、ファクトリー自身の返信を、依頼にしないため。
   * `posting` の記録がなければ、例外を投げる。
   *
   * @param target 投稿の対象。
   * @param comment 投稿したコメント。
   * @param at 今の時刻。
   */
  complete(target: PostTarget, comment: PostedComment, at: Date): void;

  /**
   * 投稿できなかったことを書く。
   *
   * `rejected` は確かに断られたこと(何も書かれていない)。数回まで試し直す。
   * `rate_limited` は、GitHub の回数の上限に当たったこと(何も書かれていない)。試す回数に数えず、上限なしで試し直す。
   * `unknown_outcome` は、書かれたか分からないこと。試し直さない。
   * `posting` の記録がなければ、例外を投げる。
   *
   * @param target 投稿の対象。
   * @param reason 失敗の種類。
   * @param at 今の時刻。
   */
  fail(
    target: PostTarget,
    reason: "rejected" | "rate_limited" | "unknown_outcome",
    at: Date,
  ): void;

  /**
   * スレッドを解決しないと決めた結果を書く。PR が今の状態でないなど。
   *
   * 返信を投稿した(`posted`)記録に書く。解決を試していないか、解決できなかった(`failed`)記録のときだけ書く。
   * 投稿した記録がなければ、例外を投げる。
   *
   * @param entryId 返信した中身。
   * @param reason 解決しなかった理由。
   * @param at 今の時刻。
   */
  skipResolve(
    entryId: string,
    reason:
      | "pull_request_closed"
      | "pull_request_merged"
      | "head_changed"
      | "pull_request_unreadable"
      | "thread_has_replies",
    at: Date,
  ): void;

  /**
   * スレッドが解決済みになったことを書く。解決した、解決済みだった、スレッドが消えていた。
   *
   * 返信を投稿した(`posted`)記録に書く。解決を試していないか、解決できなかった(`failed`)記録のときだけ書く。
   * 投稿した記録がなければ、例外を投げる。
   *
   * @param entryId 返信した中身。
   * @param reason 解決済みだった(`already_resolved`)か、スレッドが消えていた(`thread_gone`)なら、その理由。ふつうに解決したなら null。
   * @param at 今の時刻。
   */
  completeResolve(
    entryId: string,
    reason: "already_resolved" | "thread_gone" | null,
    at: Date,
  ): void;

  /**
   * スレッドを解決できなかったことを書く。
   *
   * 回数は 1 足す。ただし、回数の上限に当たった(`rate_limited`)ときは、数えない。
   * 返信を投稿した(`posted`)記録に書く。解決を試していないか、解決できなかった(`failed`)記録のときだけ書く。
   * 投稿した記録がなければ、例外を投げる。
   *
   * @param entryId 返信した中身。
   * @param reason 失敗の種類。
   * @param at 今の時刻。
   */
  failResolve(
    entryId: string,
    reason: "rejected" | "rate_limited" | "unknown_outcome",
    at: Date,
  ): void;

  /**
   * `before` より前に始めた、結果を書いていない投稿(`posting`)を、結果が分からないものにする。
   *
   * サーバーが、GitHub を呼んだ後、結果を書く前に止まったときの行である。試し直さない。
   *
   * @param beforeMs この時刻(UTC のミリ秒)より前に書いた行を対象にする。
   * @param at 今の時刻。
   * @returns 書き換えた行の数。
   */
  abandonStale(beforeMs: number, at: Date): number;

  /**
   * 作業項目の、投稿の記録をすべて返す。画面が、返信の下の1行にするために使う。
   *
   * @param workItemId 作業項目の ID。
   */
  listByWorkItem(workItemId: string): readonly RecordedPost[];

  /**
   * 返信を止めた依頼を返す。人の出番になる。
   *
   * 作業項目が確認待ちで、その依頼で始めた実行が、項目の最新の実行であるものだけ。
   * 新しい実行が始まるか、項目が確認待ちを離れると、返さなくなる。
   */
  listHeld(): readonly HeldRequest[];
}
