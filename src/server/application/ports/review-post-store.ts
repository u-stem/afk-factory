import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { ReviewDraft } from "@/server/domain/factory-settings";
import type { ReviewPostTarget } from "@/server/domain/post-transition";
import type {
  ReviewMode,
  ReviewReads,
  ReviewReport,
  ReviewTrigger,
} from "@/server/domain/pull-request-review";
import type {
  InlineFinding,
  ReadBackComment,
  ReviewPost,
  ReviewPostReason,
  ReviewStatusState,
} from "@/server/domain/review-post";

/** 投稿の候補になるレビュー1件。レビューの実行が成功で終わり、報告を持つ。 */
export type PostableReview = {
  readonly reviewId: string;
  readonly runId: string;
  readonly workItemId: string;
  /** レビューした PR の ID(GraphQL のノードの ID)。書く先は、記録のこの値だけで決める。エージェントの文からは決めない。 */
  readonly pullRequestId: string;
  /** PR があるリポジトリの、GitHub が返した正式な表記(`owner/name`)。 */
  readonly repository: string;
  /** PR があるリポジトリの GitHub の ID(GraphQL のノードの ID)。 */
  readonly repositoryId: string;
  readonly number: number;
  /** レビューした PR の先頭のコミット。 */
  readonly headSha: string;
  /** 準備のときに読んだ、ログインしているユーザーのログイン名。 */
  readonly viewerLogin: string;
  readonly mode: ReviewMode;
  /** 準備のときに読んだ、レビューの投稿方法の設定。 */
  readonly draftPolicy: ReviewDraft;
  /** 読むだけの起動が、読んだ場所の確かめ。 */
  readonly reads: ReviewReads;
  /**
   * PR が変えたファイルのうち、ファクトリーが差分を終わりまで返していないもの(`unreadFilesOf`)。変えたファイルの順。
   * 準備で変更の範囲を決められなかったときは、数えられないので null。
   */
  readonly unreadFiles: readonly string[] | null;
  readonly report: ReviewReport;
  /** 結果をエージェントに渡した前のレビュー(`report.previous`)の、指摘の数。前のレビューがないか、その報告を読めなければ null。 */
  readonly previousFindings: number | null;
  /** 実行を始めた時刻。投稿が入った時刻との比べには、この時刻を使う。実行が、自分の結果の投稿を、入れられないようにするため。 */
  readonly startedAt: Date;
  /** 実行が終わった時刻。 */
  readonly finishedAt: Date;
  /** 人が「GitHub に投稿する」を頼んだ時刻。頼んでいなければ null。頼んだレビューは、「レビューの投稿」が切れていても書く。 */
  readonly requestedAt: Date | null;
  /** 投稿の記録。まだ何も書いていなければ null。 */
  readonly post: ReviewPost | null;
  /** 投稿の記録の ID。まだ何も書いていなければ null。 */
  readonly postId: string | null;
};

/**
 * レビューの実行1回の、投稿の状態。画面と CLI が、結果の下に出す。
 *
 * `post` は、投稿の記録。まだ何も書いていなければ null。
 * `mode` と `reads` は、実行のときの方式と、読んだ場所の確かめ。読むだけの実行を、GitHub に書いてよいかの関所が読む。
 * `trigger` は、実行を始めたきっかけ。`followsHeadSha` は、同じ PR の1つ前のレビューがレビューした先頭のコミットで、前のレビューがなければ null。
 * `replyStreak` は、この実行までに続いている、返信を受けて自動で始めた再レビューの数(`replyStreak`)。この実行が `reply` でなければ 0。
 * `lineComments` は、投稿が GitHub に書いた行のコメントの数。返信が再レビューを始めるのは、行のコメントの下だけなので、画面が、自動の再レビューの回数を言うかを決めるのに使う。
 * 行のコメントの ID を読み戻し終えるまで(`commentsRead` が偽の間)と、投稿がない間は、数えられないので null である。
 * `requested` は、人か、任せたエージェントが、投稿を頼んだ印があるか。`requestedEntry` は、頼んだ入口で、頼んでいないか、記録がないか、知らない値なら null。
 * `unreadFiles` は、PR が変えたファイルのうち、ファクトリーが差分を終わりまで返していないもの(`PostableReview.unreadFiles`)。数えられなければ null。
 */
export type ReviewPostView = {
  readonly post: ReviewPost | null;
  readonly mode: ReviewMode;
  readonly reads: ReviewReads;
  readonly unreadFiles: readonly string[] | null;
  readonly trigger: ReviewTrigger;
  readonly followsHeadSha: string | null;
  readonly replyStreak: number;
  readonly lineComments: number | null;
  readonly requested: boolean;
  readonly requestedEntry: DecisionEntry | null;
};

/** `begin` に渡す、書く対象。 */
export type PostTarget = {
  readonly reviewId: string;
  /** 投稿の記録の ID。記録がなければ、この ID で足す。本文の印(`reviewMarker`)にも、同じ ID を使う。 */
  readonly postId: string;
};

/**
 * `begin` の答え。
 *
 * - `ok`: 書く権利を取った。`attempts` は、GitHub を呼ぶ回数(今の分を含む)
 * - `taken`: 記録があって、試し直せない。何も書かなかった
 * - `item_deleted`: タスクが消されている。何も書かなかった
 * - `repository_unregistered`: リポジトリが、生きているプロダクトに登録されていない。何も書かなかった
 */
type BeginResult =
  | { readonly kind: "ok"; readonly attempts: number }
  | {
      readonly kind: "taken" | "item_deleted" | "repository_unregistered";
    };

/** `complete` に渡す、書けた結果。 */
type PostedReview = {
  /** 送ったか、未送信の下書きか。 */
  readonly draft: boolean;
  /** 行のコメントをやめた理由。ふつうに書けたなら null。 */
  readonly reason: ReviewPostReason | null;
  /**
   * 実際に渡した行のコメントの控え。省けば、`begin` で書いた控えのままにする。
   * 本文だけに書き直したときは、空を渡す。控えは、レビューに実際に書いた行のコメントと、同じにする。
   */
  readonly inline?: readonly InlineFinding[];
  /** 書いたレビューの整数の ID。 */
  readonly reviewId: number;
  /** 書いたレビューの ID(GraphQL のノードの ID)。 */
  readonly nodeId: string;
  /** 記録に残してよい URL(`trustedReviewUrl`)。残せなければ null。 */
  readonly url: string | null;
  /**
   * 成功のステータスを付ける予定か。付ける条件を満たすレビューだけが真。
   * 書いた記録と同じトランザクションで、予定を書く。ステータスを付ける前にサーバーが止まっても、次の回に拾うため。
   */
  readonly statusDue?: boolean;
  /**
   * 同じ PR の同じコミットの、別の投稿の成功のステータスを止めるか。指摘のあるレビューを書いたときに真。
   * 付ける予定のものは取りやめ、付けたものは、保留に書き換える予定にする。書いた記録と同じトランザクションで、予定を書く。
   */
  readonly supersedesStatus?: boolean;
};

/** ステータスを付ける予定のコミット。`kind` は、付ける状態。 */
type StatusDue = {
  readonly postId: string;
  readonly repository: string;
  readonly sha: string;
  readonly kind: "success" | "pending";
  /** 付ける予定になった時刻(UTC のミリ秒)。期間を過ぎたら、もう試さないために使う。 */
  readonly sinceMs: number;
  /** 人が「GitHub に投稿する」を頼んだレビューの投稿か。「レビューの投稿」が切れている間は、この投稿だけを片付ける。 */
  readonly requested: boolean;
};

/** 見張る下書き。あなたが送ったか、捨てたかを、読み戻して確かめる。 */
type WatchedDraft = {
  readonly postId: string;
  /** レビューのタスクの ID。 */
  readonly workItemId: string;
  /** PR の ID(GraphQL のノードの ID)。 */
  readonly pullRequestId: string;
  readonly repository: string;
  readonly number: number;
  /** 書いた下書きの ID(GraphQL のノードの ID)。 */
  readonly githubNodeId: string;
  /** 人が「GitHub に投稿する」を頼んだレビューの投稿か。 */
  readonly requested: boolean;
};

/** 行のコメントを読み戻す対象の投稿。 */
type UnreadComments = {
  readonly postId: string;
  readonly repository: string;
  readonly number: number;
  /** 書いたレビューの整数の ID。 */
  readonly githubReviewId: number;
  /** 人が「GitHub に投稿する」を頼んだレビューの投稿か。 */
  readonly requested: boolean;
};

/**
 * レビューの GitHub への投稿の記録の保存先。
 *
 * 投稿は、1回までにする。`begin` が、GitHub を呼ぶ前に、呼ぶ権利を1つのトランザクションで取る。
 * 呼んだ結果が分からないものは、`posting` のまま残るか、`fail` で分からなかったと書く。どちらも、確かめずには、`begin` が許さない。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。ただし、候補の読み出し(`listPostable`)は、その行のレビューだけを外す。
 */
export interface ReviewPostStore {
  /**
   * 投稿が入った時刻を返す。まだなければ、`now` を書いて返す。
   *
   * この時刻より前に終わったレビューは、投稿しない。
   *
   * @param now 今の時刻。
   */
  enabledAt(now: Date): Date;

  /** 投稿が切れていることを書く。入った時刻を忘れる。次に入ったときの時刻が、新しい境になる。 */
  disable(): void;

  /**
   * 投稿の候補のレビューを返す。
   *
   * 次をすべて満たすレビューだけを返す。
   * - 実行が成功で終わり、報告を読み戻せる
   * - その実行が、タスクの最新の実行である。やり直したタスクの、前のレビューは返さない
   * - タスクが消されておらず、確認待ちか完了である。ただし、人が頼んだ投稿(`requestedAt`)は、確認待ちの間だけである。完了にしたタスクの頼みは、取り下げたものとして返さない
   * - 投稿の記録がないか、まだ試せる状態である(待ち、呼ぶ前の失敗、結果が分からないもの)
   *
   * 並びは、実行が終わった古い順にする。
   * 行に正しくない値(知らない状態、知らない理由)があれば、そのレビューだけを外す。ほかのレビューは、返す。
   *
   * @param onInvalid 正しくない行のために外したレビューの ID を受け取る関数。
   */
  listPostable(
    onInvalid: (reviewId: string) => void,
  ): readonly PostableReview[];

  /**
   * 人が「GitHub に投稿する」を頼めるレビューを返す。タスクの、いちばん新しい実行のレビューだけである。
   *
   * 次をすべて満たすときだけ返す。
   * - 実行が成功で終わり、報告を読み戻せる
   * - その実行が、タスクの最新の実行である
   * - タスクが消されておらず、確認待ちである。完了したタスクは、頼めない
   * - 投稿の記録がないか、投稿しなかった(`skipped`)記録である
   * 頼めるかの決めは、呼ぶ側が行う(`reviewPostRequestStanding`)。
   *
   * @param workItemId タスクの ID。
   * @returns 該当するレビュー。なければ undefined。
   */
  findRequestable(workItemId: string): PostableReview | undefined;

  /**
   * 人か、任せたエージェントが、投稿を頼んだことを書く。見張りが、次の回に書く。
   *
   * 確かめと書き込みは、1つのトランザクションで行う。
   * - 投稿の記録がなければ、頼んだ時刻を書く。すでに頼んであれば、何も書かない(`already`)
   * - 人が頼めば投稿できる理由(`before_enabled`、`window_expired`、`waiting_expired`)で投稿しなかった記録があれば、その記録を消して、頼んだ時刻を書く。見張りが、書き直す
   * - それ以外の記録があれば、何も書かない(`not_requestable`)
   *
   * @param reviewId レビューの記録の ID。
   * @param at 今の時刻。
   * @param entry 頼んだ入口。時刻と一緒に書く。すでに頼んであれば、書き換えない。
   */
  requestPost(
    reviewId: string,
    at: Date,
    entry: DecisionEntry,
  ): "requested" | "already" | "not_requestable";

  /**
   * 投稿を始める印を書き、GitHub を呼ぶ権利を取る。
   *
   * 確かめと書き込みは、1つのトランザクションで行う。
   * - タスクが消えていれば、何も書かない
   * - リポジトリが、生きているプロダクトに登録されていなければ、何も書かない
   * - 記録がなければ、`posting` の行を足す。呼ぶ回数は 1
   * - 待っている記録と、確かに書かれていない(`rejected`、`rate_limited`)記録を、書く権利を渡してよいとき(`canBeginReviewPost`)は、`posting` に戻し、回数を 1 足す
   * - 結果が分からない記録は、`posting` に戻さない。書かれていないと確かめたら、先に `confirmAbsent` で、確かに書かれていない失敗にする
   * - それ以外は、何も書かない
   *
   * @param target 書く対象。
   * @param at 今の時刻。
   * @param inline GitHub に渡す行のコメントが、どの指摘のものかの控え。渡す順に並べる。省くか空なら、控えを持たない。試し直すときは、書き換える。
   * @param headMoved 書く直前の PR の先頭が、レビューした版から動いていたか。記録に書く。試し直すときは、書き換える。省くと、分からないものとして書く(null)。
   */
  begin(
    target: PostTarget,
    at: Date,
    inline?: readonly InlineFinding[],
    headMoved?: boolean,
  ): BeginResult;

  /**
   * GitHub を呼ばずに決めた結果を書く。止めたか、投稿しなかったか、未送信のレビューが片づくのを待っている。
   *
   * 記録がないか、待っているか、確かに書かれていない記録のときだけ書く。結果が分からない記録は、書き換えない。
   * 待つときは、回数を変えない。
   * 待っている記録に、同じ待ちを書き直してよい。理由と時刻を書き換える。
   *
   * @param target 書く対象。
   * @param result 状態と理由。待つときは、理由を持たない。
   * @param at 今の時刻。
   * @returns 書けたら true。
   */
  settle(
    target: PostTarget,
    result:
      | {
          // 書ける状態は、動きの表(`REVIEW_POST_TRANSITIONS.settle`)が決める。
          readonly state: Exclude<
            ReviewPostTarget<"settle">,
            "waiting_pending_review"
          >;
          readonly reason: ReviewPostReason;
        }
      | {
          readonly state: Extract<
            ReviewPostTarget<"settle">,
            "waiting_pending_review"
          >;
          /** 待たせているのが、ファクトリーが前に書いた下書きなら `factory_draft`。 */
          readonly reason: "factory_draft" | null;
        },
    at: Date,
  ): boolean;

  /**
   * 結果が分からない投稿を、GitHub を読んで、書かれていないと確かめたことを書く。
   *
   * 確かに書かれていない失敗(`rejected`)にする。回数は、そのままである。待つ長さの後に、試し直せる。
   * 結果が分からない記録がなければ、例外を投げる。
   *
   * @param postId 投稿の記録の ID。
   * @param at 今の時刻。
   */
  confirmAbsent(postId: string, at: Date): void;

  /**
   * 書いた呼び出しを、待つ状態に戻す。GitHub が、未送信のレビューが既にあると断ったときに使う。
   *
   * 回数は、1 戻す。何も書かれていないためである。
   * `posting` の記録がなければ、例外を投げる。
   *
   * @param postId 投稿の記録の ID。
   * @param at 今の時刻。
   */
  release(postId: string, at: Date): void;

  /**
   * 書けたことを書く。
   *
   * 記録の更新と、行のコメントの記録は、別の操作(`recordComments`)で書く。
   * `posting` か、結果が分からない記録がなければ、例外を投げる。
   *
   * @param postId 投稿の記録の ID。
   * @param posted 書いたレビュー。
   * @param at 今の時刻。
   */
  complete(postId: string, posted: PostedReview, at: Date): void;

  /**
   * 書いたレビューの、行のコメントの ID を書く。書き終えたことも、同じトランザクションで書く。
   *
   * 修正依頼の受け取りが、これらのコメントと、その下の返信を、依頼にしないために読む(`factoryNodeIds`)。
   * `begin` で控えた、渡した行のコメントと、コメントの本文の印とパスが合うときは、コメントが書いた指摘の位置も書く(`matchInlineComments`)。
   * 合わないコメントは、ID だけを書き、指摘とは結ばない。
   * 書いた結果を、ファクトリーが見ていない投稿(`unobserved`)は、読み戻しが、行のコメントを1件も返さず、控えが指摘を持つとき、本文だけに書かれている。
   * そのときは、控えを空に書き直す。行のコメントが書かれなかったのに、指摘が、スレッドも本文の返信も持たないままにならないため。
   * ファクトリーが書いた結果を見た投稿は、控えが、渡したものを正しく表す(`complete` の `inline`)。読み戻しが空でも、控えは書き直さない。読み戻しの遅れで、スレッドを失わないため。
   * 書き直すのは、読み戻しを書き終える前(`commentsRead` が偽)だけである。スレッドへの返信は、読み戻しを書き終えた後に始まるので、返信を書いた指摘は、本文の返信の対象にならない。
   *
   * @param postId 投稿の記録の ID。
   * @param comments 読み戻した行のコメント。GitHub が返した順に並べる。読み切って、1件もなければ空。レビューが読めなかったなら null で、控えは書き直さない。
   * @param unobserved 結果が分からず、あとで印で見つけた投稿の、最初の読み戻しなら真。既定は偽。
   */
  recordComments(
    postId: string,
    comments: readonly ReadBackComment[] | null,
    unobserved?: boolean,
  ): void;

  /**
   * 行のコメントを、まだ読み戻していない投稿を返す。読み戻しに失敗した投稿を、次の回に読み直すために使う。
   */
  listUnreadComments(): readonly UnreadComments[];

  /**
   * 結果が分からない投稿を、期間を過ぎたので、もう確かめないことにする。状態は、結果が分からないまま、理由を `unknown_expired` にする。
   *
   * 結果が分からない記録がなければ、例外を投げる。
   *
   * @param postId 投稿の記録の ID。
   * @param at 今の時刻。
   */
  expireUnknown(postId: string, at: Date): void;

  /**
   * 下書きとして書いた投稿のうち、`sinceMs` 以降に書いたものを返す。あなたが送ったか、捨てたかを、読み戻して確かめるために使う。
   *
   * @param sinceMs この時刻(UTC のミリ秒)以降に書いた下書きを返す。
   */
  listDrafts(sinceMs: number): readonly WatchedDraft[];

  /**
   * 下書きを、あなたが送ったことを書く。状態を `posted` にする。
   *
   * 下書きの投稿がなければ、例外を投げる。
   *
   * @param postId 投稿の記録の ID。
   * @param at 今の時刻。
   */
  markDraftSubmitted(postId: string, at: Date): void;

  /**
   * 下書きを、あなたが捨てたことを書く。状態を `discarded` にする。
   *
   * 下書きの投稿がなければ、例外を投げる。
   *
   * @param postId 投稿の記録の ID。
   * @param at 今の時刻。
   */
  markDraftDiscarded(postId: string, at: Date): void;

  /** ステータスを付ける予定の投稿を返す。付ける前にサーバーが止まった投稿と、保留に書き換える投稿を、拾うために使う。 */
  listStatusDue(): readonly StatusDue[];

  /**
   * 投稿できなかったことを書く。
   *
   * `rejected` は確かに断られたこと(何も書かれていない)。数回まで試し直す。
   * `rate_limited` は、GitHub の回数の上限に当たったこと(何も書かれていない)。試す回数に数えず、上限なしで試し直す。
   * `unknown_outcome` は、書かれたか分からないこと。次の回に、GitHub を読んで確かめる。
   * `posting` の記録がなければ、例外を投げる。
   *
   * @param postId 投稿の記録の ID。
   * @param reason 失敗の種類。
   * @param at 今の時刻。
   * @param options `uncounted` が真なら、試す回数に数えない(1戻す)。
   *   書き直しを、ファクトリーの都合(書く数の上限)で見送ったときに使う。GitHub が断った回数に、含めないため。
   *   `rate_limited` は、この指定なしでも数えない。
   */
  fail(
    postId: string,
    reason: "rejected" | "rate_limited" | "unknown_outcome",
    at: Date,
    options?: { readonly uncounted: boolean },
  ): void;

  /**
   * コミットステータスの結果を書く。付ける予定は、これで消える。
   *
   * @param postId 投稿の記録の ID。
   * @param status 結果。null は、付けずに取りやめること。
   */
  recordStatus(postId: string, status: ReviewStatusState | null): void;

  /**
   * 同じ PR の同じコミットに、あとから終わった、指摘のあるレビューの報告があるか。
   *
   * 書いたかどうか(止めたか、失敗したか、投稿していないか)は、問わない。指摘のある報告が、あるだけで、成功を付けない理由になる。
   * 決まった形にならなかった報告と、長さで切った報告も、指摘があるものとして数える。止めた報告と、確かめていないことだけの報告は、数えない。
   * 成功のステータスを付ける直前に確かめる。
   *
   * @param postId 投稿の記録の ID。
   */
  hasNewerFindings(postId: string): boolean;

  /**
   * `before` より前に始めた、結果を書いていない投稿(`posting`)を、結果が分からないものにする。
   *
   * サーバーが、GitHub を呼んだ後、結果を書く前に止まったときの行である。
   *
   * @param beforeMs この時刻(UTC のミリ秒)より前に書いた行を対象にする。
   * @param at 今の時刻。
   * @returns 書き換えた行の数。
   */
  abandonStale(beforeMs: number, at: Date): number;

  /**
   * タスクの、レビューの実行ごとの、投稿の状態を返す。画面と CLI が、投稿の状態を出すために使う。
   *
   * レビューの記録(`pull_request_reviews`)を持つ実行だけを返す。
   *
   * @param workItemId タスクの ID。
   * @returns 実行の ID から、投稿の状態への写し。
   */
  listByWorkItem(workItemId: string): ReadonlyMap<string, ReviewPostView>;

  /**
   * この PR に、ファクトリーが書いたレビューと行のコメントの ID を返す。
   *
   * 修正依頼の受け取りが、ファクトリー自身のレビューと、その下の返信を、依頼にしないために使う。
   *
   * @param pullRequestId PR の ID(GraphQL のノードの ID)。
   */
  factoryNodeIds(pullRequestId: string): ReadonlySet<string>;
}
