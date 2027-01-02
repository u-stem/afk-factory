import { APP_NAME } from "@/server/domain/app-name";
import {
  REVIEW_DRAFTS,
  type ReviewDraft,
} from "@/server/domain/factory-settings";
import {
  FACTORY_POST_MARKER,
  isPostMarkerLine,
} from "@/server/domain/github-comment";
import { isOneOf } from "@/server/domain/is-one-of";
import { codeSpan } from "@/server/domain/markdown-code";
import {
  canRetryAfterFailure,
  MAX_POST_ATTEMPTS,
  NOT_WRITTEN_REASONS,
} from "@/server/domain/post-attempt";
import {
  FINDING_DEPTH_TEXTS,
  FINDING_LABELS,
  type FindingDepth,
  type FindingLabel,
  type FindingVerdict,
  type ReadOnlyReason,
  REVIEW_CONSENT_WINDOW_MS,
  type ReviewCompletion,
  type ReviewFinding,
  SETTLING_VERDICTS,
} from "@/server/domain/pull-request-review";
import { isFullName } from "@/server/domain/repository-name";
import {
  HANDOFF_REFUSAL_REASONS,
  type HandoffRefusal,
} from "@/server/domain/review-handoff";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

/** `ReviewPostState` の値の一覧。 */
export const REVIEW_POST_STATES = [
  "waiting_pending_review",
  "posting",
  "posted",
  "posted_draft",
  "held",
  "skipped",
  "failed",
  "unknown",
  "discarded",
] as const;

/**
 * レビュー1件の、GitHub への投稿の状態。
 *
 * - `waiting_pending_review`: GitHub に、あなたの未送信のレビューがある。ファクトリーが前に書いた下書きのときは、理由が `factory_draft` になる。GitHub は、1人に1つの PR につき1つの未送信のレビューしか許さない。呼ばずに待つ。試す回数に数えない。毎回の回で読み直す
 * - `posting`: 投稿を始める印を書いた。GitHub を呼ぶ前に書き、結果を書くまで残る。結果を書く前に止まると、結果が分からない
 * - `posted`: レビューを送った
 * - `posted_draft`: 未送信のレビューとして書いた。あなたが GitHub で読んで、送る
 * - `held`: 止めた。投稿していない。本文か読んだ場所が、決まりに当たった(`HELD_REASONS`)
 * - `skipped`: 投稿しなかった。PR や設定が、今の状態でないなど(`SKIPPED_REASONS`)
 * - `failed`: 投稿できなかった。確かに断られたなら、数回まで試し直す(`NOT_WRITTEN_REASONS`)
 * - `unknown`: 書かれたか分からない。次の回に、あなたのレビューを読んで、印を探す。確かめられなければ、このまま残す。期間を過ぎたら、もう確かめない(`unknown_expired`)
 * - `discarded`: 下書きとして書いたレビューを、あなたが GitHub で捨てた。読み戻して見つけた。もう書かない
 *
 * `pull_request_review_posts.state` は CHECK を付けず、この値で決める。
 */
export type ReviewPostState = (typeof REVIEW_POST_STATES)[number];

/**
 * 値が `ReviewPostState` かを答える。DB の状態の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isReviewPostState(value: string): value is ReviewPostState {
  return isOneOf(REVIEW_POST_STATES, value);
}

/**
 * 本文か読んだ場所を止めた理由。止めた本文の中身は、記録に書かない。
 *
 * - `local_path`: この Mac のフォルダのパスを短い名前に書き換えても、この Mac のパスか名前が残る
 * - `leak_found`: 秘密の値の走査が、何かを見つけた
 * - `mention_found`: 書き換えても、宛先を含む語(`@名前`)がコードの外に残るか、書き換えが落ち着かなかった
 * - `reads_outside`: 読むだけのレビューが、作業のフォルダの外を、実際に読んだ
 * - `reads_unknown_form`: 読むだけのレビューの出力に、サーバーが知らない形の行か道具があった。読んだ場所の確かめを、見落としたかもしれない
 * - `reads_unconfirmed`: 読むだけのレビューの、読んだ場所の確かめが、実行まで届いていないか、道具の呼び出しと結果が結べない。一時停止と再開でも起きる
 */
const HELD_REASONS = [
  "local_path",
  "leak_found",
  "mention_found",
  "reads_outside",
  "reads_unknown_form",
  "reads_unconfirmed",
] as const;

/**
 * 指摘を、行のコメントにせず、本文にまとめた理由。
 *
 * - `body_only`: GitHub が、指摘の場所を解決できないと断ったので、本文だけで書き直した
 * - `commit_rejected`: GitHub が、レビューしたコミットを断ったので、本文だけで書き直した。PR の先頭が動いた後に起きる
 */
const FALLBACK_REASONS = ["body_only", "commit_rejected"] as const;

/**
 * 投稿しなかった理由。
 *
 * - `before_enabled`: レビューが終わった後に、投稿を入れた。さかのぼって投稿しない
 * - `window_expired`: レビューが終わってから、投稿する期間(`POST_WINDOW_MS`)を過ぎた
 * - `repository_unregistered`: リポジトリが、生きているプロダクトに登録されていない
 * - `pull_request_closed`: PR が、マージされずに閉じられた
 * - `pull_request_merged`: PR がマージされた
 * - `pull_request_unreadable`: GitHub が PR を返さない(見つからない、権限がない)
 * - `label_missing`: ラベルが、PR から外された
 * - `label_not_yours`: ラベルが、あなたが付けたものと確かめられない
 * - `repository_renamed`: 書く先のリポジトリの名前が、記録した名前と違う。作り直されたか、名前が変わった
 * - `waiting_expired`: 未送信のレビューを待つ間に、期間を過ぎた
 * - `head_moved`: 投稿を頼んだ後に、PR の先頭が、レビューした版から動いていた。古い版についての文を、書かない
 */
const SKIPPED_REASONS = [
  "head_moved",
  "repository_renamed",
  "waiting_expired",
  "before_enabled",
  "window_expired",
  "repository_unregistered",
  "pull_request_closed",
  "pull_request_merged",
  "pull_request_unreadable",
  "label_missing",
  "label_not_yours",
] as const;

/**
 * 結果が分からなかった理由。
 *
 * - `unknown_outcome`: 書いたか分からない。次の回に、GitHub を読んで確かめる
 * - `unknown_expired`: 期間を過ぎても、確かめられなかった。もう確かめない
 */
const UNKNOWN_REASONS = ["unknown_outcome", "unknown_expired"] as const;

/**
 * 未送信のレビューを待っている理由。
 *
 * - `factory_draft`: 待たせているのが、ファクトリーが前に書いた下書きである(ファクトリーの印がある)。あなたが GitHub で送るか捨てると、書く
 */
const WAITING_REASONS = ["factory_draft"] as const;

/**
 * 投稿の記録に書く理由の区分。状態ごとに、取りうる区分が決まる。
 * 投稿できなかった(`failed`)理由は、返信と共通である(`NOT_WRITTEN_REASONS`)。
 */
const REVIEW_POST_REASONS = [
  ...HELD_REASONS,
  ...FALLBACK_REASONS,
  ...SKIPPED_REASONS,
  ...NOT_WRITTEN_REASONS,
  ...UNKNOWN_REASONS,
  ...WAITING_REASONS,
] as const;

export type ReviewPostReason = (typeof REVIEW_POST_REASONS)[number];

/**
 * 値が `ReviewPostReason` かを答える。DB の理由の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isReviewPostReason(value: string): value is ReviewPostReason {
  return isOneOf(REVIEW_POST_REASONS, value);
}

/**
 * コミットステータスの結果。
 *
 * - `success`: 指摘がないと伝えるステータスを付けた
 * - `pending`: 同じコミットに、あとから指摘のあるレビューを書いたので、成功を、保留に書き換えた
 * - `pending_failed`: 成功を、保留に書き換えられなかった。前のレビューが付けた成功が、GitHub に残っている
 * - `failed`: ステータスを付けられなかった。レビューの投稿には、影響しない
 *
 * 失敗(`failure`)は、付けない。必須のチェックにしてはいけない。
 */
export type ReviewStatusState =
  "success" | "pending" | "pending_failed" | "failed";

/**
 * レビュー1件の投稿の記録。画面と CLI が、1行の状態にする。
 *
 * `draft` は、未送信のレビューとして書いたか。`posted_draft` のときと、結果が分からないものを後から見つけたときに真になる。
 */
export type ReviewPost = {
  readonly state: ReviewPostState;
  readonly reason: ReviewPostReason | null;
  /** GitHub を呼んだ回数。待った回と、回数の上限に当たった回は、数えない。 */
  readonly attempts: number;
  /** 書いたレビューの URL。GitHub が返した、同じリポジトリの PR の URL だけを持つ。 */
  readonly url: string | null;
  readonly draft: boolean;
  /**
   * 書く直前に、PR の先頭が、レビューした版から動いていたか。GitHub を呼ぶ前に記録する。
   * 呼ばずに決めた記録と、記録を足す前の投稿は null(分からない)。
   */
  readonly headMoved: boolean | null;
  /** コミットステータスの結果。付けなかったら null。 */
  readonly status: ReviewStatusState | null;
  /** 状態を最後に書いた時刻。 */
  readonly updatedAt: Date;
};

/**
 * 投稿の記録が、`isReviewPostDue` で真になりうる状態。
 * 投稿の候補を探す問い合わせが、この状態だけを読む。`isReviewPostDue` の分け方と、同じでなければならない。
 */
export const REVIEW_POST_DUE_STATES = [
  "waiting_pending_review",
  "failed",
  "unknown",
] as const satisfies readonly ReviewPostState[];

/**
 * 投稿を、この回で扱うかを答える。書く権利を取ってよいか(`canBeginReviewPost`)とは、別の問いである。
 *
 * - 記録がない: 扱う
 * - `waiting_pending_review`: 扱う。毎回の回で、未送信のレビューが消えたかを確かめる
 * - `unknown`: 扱う。ただし、書かれたかを確かめて、確かに書かれていないときだけ書き直す。確かめる前に、書く権利は取れない
 * - `failed`: 確かに書かれていない失敗だけが、待つ長さ(`POST_RETRY_DELAY_MS`)の後に扱える。断られた(`rejected`)投稿は、回数の上限(`MAX_POST_ATTEMPTS`)の中でだけ。回数の上限に当たった(`rate_limited`)投稿は、数えない
 * - ほかの状態: 扱わない
 *
 * @param post 投稿の記録。なければ null。
 * @param now 今の時刻。
 */
export function isReviewPostDue(post: ReviewPost | null, now: Date): boolean {
  if (post === null) return true;
  switch (post.state) {
    case "waiting_pending_review":
      return true;
    case "unknown":
      // 期間を過ぎて、もう確かめないと決めたものは、扱わない。
      return post.reason !== "unknown_expired";
    case "failed":
      return canRetryAfterFailure(post, now);
    case "posting":
    case "posted":
    case "posted_draft":
    case "held":
    case "skipped":
    case "discarded":
      return false;
  }
}

/**
 * 投稿が、もう試されないかを答える。画面が、「N 回試して終えました。」と伝え、やり直せるときは「やり直す」でやり直せることを添える。
 *
 * - 確かに断られた(`rejected`)投稿が、回数の上限(`MAX_POST_ATTEMPTS`)を使い切った
 * - 期間を過ぎて、書いたかを確かめるのをやめた(`unknown_expired`)
 * 回数の上限に当たった(`rate_limited`)投稿は、いつか試し直すので、含まない。
 *
 * DB の列から読んだままの値を渡せるよう、状態と理由は文字列で受ける。
 *
 * @param post 投稿の記録。
 */
export function isFinalReviewPost(post: {
  readonly state: string;
  readonly reason: string | null;
  readonly attempts: number;
}): boolean {
  if (post.state === "unknown") return post.reason === "unknown_expired";
  return (
    post.state === "failed" &&
    post.reason !== "rate_limited" &&
    post.attempts >= MAX_POST_ATTEMPTS
  );
}

// もう書き込みのない、片付いた状態。
const SETTLED_REVIEW_POST_STATES = [
  "posted",
  "posted_draft",
  "held",
  "skipped",
  "discarded",
] as const satisfies readonly ReviewPostState[];

/**
 * 投稿が、片付いているかを答える。結果が出ているか(`posted`、`posted_draft`、`held`、`skipped`、`discarded`)、もう試されない(`isFinalReviewPost`)とき、真になる。
 * 待っているか、書き込みの途中か、これから試し直す記録は、片付いていない。
 *
 * DB の列から読んだままの値を渡せるよう、状態と理由は文字列で受ける。
 *
 * @param post 投稿の記録。
 */
export function isReviewPostSettled(post: {
  readonly state: string;
  readonly reason: string | null;
  readonly attempts: number;
}): boolean {
  return (
    SETTLED_REVIEW_POST_STATES.some((state) => state === post.state) ||
    isFinalReviewPost(post)
  );
}

// 頼めば、あとから投稿できる、投稿しなかった理由。投稿を試す前に決まった理由のうち、今は、決めた条件が外れているもの。
// PR が閉じられたことなどの、世界の側の理由と、試して断られた理由は、頼んでも変わらないので、含めない。
const REQUESTABLE_SKIPPED_REASONS: readonly ReviewPostReason[] = [
  "before_enabled",
  "window_expired",
  "waiting_expired",
];

/**
 * あとから頼む投稿(「GitHub に投稿する」)の、頼める状態。
 *
 * - `requestable`: 今、頼める
 * - `requested`: もう頼んであり、見張りが書くのを待っている
 * - `unavailable`: 頼めない
 */
export type ReviewPostRequestStanding =
  "requestable" | "requested" | "unavailable";

/**
 * レビューの投稿を、頼めるかを、保存した記録だけから決める。
 *
 * 頼めるのは、書くつもりで試していないレビューだけである。
 * - 記録がなく、「レビューの投稿」が切れている。入っていれば、見張りが書くので、頼まなくてよい
 * - 投稿しなかった理由が、投稿が入る前に終わった(`before_enabled`)か、期間を過ぎた(`window_expired`、`waiting_expired`)
 * 試して断られたか、結果が分からないか、関所が止めたか、PR の側の理由で投稿しなかったものは、今までの扱いのままにする。
 * 記録がなく、すでに頼んであるレビューは、`requested` である。頼み直しは、何も変えない。
 * タスクの状態、PR の今の姿は、ここでは見ない。呼ぶ側が確かめる。
 *
 * @param input `post` は投稿の記録。`requested` は、頼んだ印があるか。`postingOn` は、「レビューの投稿」が入っているか。
 */
export function reviewPostRequestStanding(input: {
  readonly post: ReviewPost | null;
  readonly requested: boolean;
  readonly postingOn: boolean;
}): ReviewPostRequestStanding {
  const { post } = input;
  if (post === null) {
    if (input.requested) return "requested";
    return input.postingOn ? "unavailable" : "requestable";
  }
  return isRequestableSkip(post) ? "requestable" : "unavailable";
}

/**
 * 投稿しなかった記録が、頼めば投稿できる理由のものかを答える。
 *
 * @param post 投稿の記録。
 */
export function isRequestableSkip(post: ReviewPost): boolean {
  return (
    post.state === "skipped" &&
    post.reason !== null &&
    REQUESTABLE_SKIPPED_REASONS.includes(post.reason)
  );
}

/**
 * 頼んだ投稿を、PR の今の姿に照らして、書いてよいかを決める。
 *
 * PR が開いていて、先頭がレビューした版のままであることを求める。
 * 先頭が動いていれば、報告は古い版についてのものなので、書かない。「やり直す」でレビューをもう一度行う。
 * 自動の投稿は、先頭が動いても、動いたと断って書く。頼んだ投稿は、今の PR についての文として読まれるので、書かない。
 *
 * @param pullRequest 読み直した PR の状態と先頭。
 * @param reviewedHeadSha レビューした先頭のコミット。
 * @returns 書いてよければ null。書かないなら、理由。
 */
export function judgeRequestedPost(
  pullRequest: {
    readonly state: "open" | "closed" | "merged";
    readonly headSha: string;
  },
  reviewedHeadSha: string,
): "pull_request_closed" | "pull_request_merged" | "head_moved" | null {
  if (pullRequest.state === "closed") return "pull_request_closed";
  if (pullRequest.state === "merged") return "pull_request_merged";
  return pullRequest.headSha === reviewedHeadSha ? null : "head_moved";
}

/**
 * 投稿する期間(`POST_WINDOW_MS`)の起点を返す。
 *
 * ふつうは、レビューが終わった時刻である。頼んだ投稿は、頼んだ時刻を、起点にする。古いレビューを、頼んだ後に、期間切れで、書けなくしないため。
 *
 * @param finishedAt レビューが終わった時刻。
 * @param requestedAt 頼んだ時刻。頼んでいなければ null。
 */
export function reviewPostWindowStart(
  finishedAt: Date,
  requestedAt: Date | null,
): Date {
  return requestedAt !== null && requestedAt.getTime() > finishedAt.getTime()
    ? requestedAt
    : finishedAt;
}

/**
 * 書いた下書きを、見張る長さ(ミリ秒)。
 *
 * 下書きは、あなたが送るか捨てるまで残る。過ぎた下書きは、もう読み戻さない。
 * 設定にはしない。
 */
export const REVIEW_DRAFT_WATCH_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * 本文が、ファクトリーが書いたレビューの印(`reviewMarker`)を含むかを答える。どの投稿の印でもよい。
 *
 * あなたの未送信のレビューが、ファクトリーが前に書いた下書きかを見分けるために使う。
 *
 * @param body レビューの本文。
 */
export function isFactoryReviewBody(body: string): boolean {
  return (
    body.includes(REVIEW_MARKER_PREFIX) ||
    body.includes(FORMER_REVIEW_MARKER_PREFIX)
  );
}

/** 投稿の枠を作る、コミットステータスの文脈。 */
export const REVIEW_STATUS_CONTEXT = `${APP_NAME}/review`;

/** 行のコメントの数の上限。これを超えた指摘は、本文にまとめる。 */
export const MAX_REVIEW_INLINE_COMMENTS = 20;

/** 本文の長さの上限(UTF-16 の単位の数)。GitHub の上限(65536)より小さくする。 */
export const REVIEW_BODY_MAX_LENGTH = 60_000;

// ファクトリーの印の、postId の前までの部分。
const REVIEW_MARKER_PREFIX = `<!-- ${APP_NAME}-review:`;

// 前の名前の印の、同じ部分。GitHub に残っている投稿を読むためだけに持つ。データの互換のためである。
const FORMER_REVIEW_MARKER_PREFIX = "<!-- afk-factory-review:";

/**
 * レビューの本文に書く、ファクトリーの印。行のコメントの印は、別である(`findingMarker`)。
 *
 * 本文の2行目に書く。エージェントが書いた文より前である。この文を含む自分のレビューを探して、結果が分からなかった投稿が、書かれたかを確かめる。
 *
 * @param postId 投稿の記録の ID。
 */
export function reviewMarker(postId: string): string {
  return `${REVIEW_MARKER_PREFIX}${postId} -->`;
}

/**
 * 本文が、この投稿の印(`reviewMarker`)を含むかを答える。前の名前の印も含む。
 *
 * @param body レビューの本文。
 * @param postId 投稿の記録の ID。
 */
export function hasReviewMarker(body: string, postId: string): boolean {
  return (
    body.includes(reviewMarker(postId)) ||
    body.includes(`${FORMER_REVIEW_MARKER_PREFIX}${postId} -->`)
  );
}

// 行のコメントの印の、先頭より後の形。投稿の ID と、指摘の位置の間は `#` で区切る。
const FINDING_MARKER_REST = /^([^#\s]+)#(0|[1-9]\d*) -->$/;

// 行のコメントの印の、先頭より後を読む。印でなければ null。
function findingMarkerRest(line: string): RegExpExecArray | null {
  const prefix = [REVIEW_MARKER_PREFIX, FORMER_REVIEW_MARKER_PREFIX].find(
    (candidate) => line.startsWith(candidate),
  );
  return prefix === undefined
    ? null
    : FINDING_MARKER_REST.exec(line.slice(prefix.length));
}

/**
 * 行のコメントに書く、ファクトリーの印。本文の印(`reviewMarker`)の末尾に、指摘の位置を足す。
 *
 * GitHub の画面には出ない。読み戻したコメントを、書いた指摘に結ぶために使う(`matchInlineComments`)。
 * 本文の印を探す側(`hasReviewMarker`)は、この形に当たらない。ファクトリーの印を探す側(`isFactoryReviewBody`)は、当たる。
 *
 * @param postId 投稿の記録の ID。
 * @param index 指摘の、報告の中での位置。
 */
export function findingMarker(postId: string, index: number): string {
  return `${REVIEW_MARKER_PREFIX}${postId}#${index} -->`;
}

/**
 * 行のコメントの本文から、ファクトリーの印(`findingMarker`)を読む。
 *
 * 1行目がファクトリーの印(`isPostMarkerLine`)で、2行目が行のコメントの印のときだけ読む。
 * エージェントの文は、この2行より後に置くので、偽の印は読まない。
 * 位置を持たない、前の形の印(`reviewMarker`)は、読めない。
 *
 * @param body 行のコメントの本文。
 * @returns 投稿の ID と、指摘の位置。読めなければ null。
 */
export function parseFindingMarker(
  body: string,
): { readonly postId: string; readonly index: number } | null {
  const [first, second] = body.split(/\r?\n/);
  if (!isPostMarkerLine(first) || second === undefined) return null;
  const matched = findingMarkerRest(second);
  const postId = matched?.[1];
  const index = Number(matched?.[2]);
  if (postId === undefined || !Number.isSafeInteger(index)) return null;
  return { postId, index };
}

/**
 * レビューの投稿方法。
 *
 * - `immediate`: 送る(`COMMENT`)
 * - `draft`: 送らない下書き(未送信のレビュー)。あなたが GitHub で読んで、送る
 */
export type PostMode = "immediate" | "draft";

/**
 * レビューの投稿方法を決める。
 *
 * 設定(`ReviewDraft`)で決める。
 * - `all`: すべて下書きにする。ユーザー自身の PR も下書きにする
 * - `others`: ユーザー自身が書いた、同じリポジトリの PR は、すぐ送る。ほかの人の PR と、フォークの PR(ユーザー自身のものも)は、下書きにする
 * - `none`: すべてすぐに送信する
 *
 * @param input `authorIsViewer` は、書いたのがログインしているユーザー自身か。`isCrossRepository` は、フォークから出された PR か。`draft` は、使う設定の値。
 */
export function judgePostMode(input: {
  readonly authorIsViewer: boolean;
  readonly isCrossRepository: boolean;
  readonly draft: ReviewDraft;
}): PostMode {
  switch (input.draft) {
    case "all":
      return "draft";
    case "none":
      return "immediate";
    case "others":
      return input.authorIsViewer && !input.isCrossRepository
        ? "immediate"
        : "draft";
  }
}

/**
 * 2つの設定のうち、厳しい方(下書きにする範囲が広い方)を返す。
 *
 * レビューの準備のときの設定と、投稿のときの設定の、厳しい方に合わせる。実行の間に設定を緩めても、その実行の結果が、緩い方で書かれないためである。
 * 厳しさの順は、`all`、`others`、`none` である。
 *
 * @param first 1つ目の設定。
 * @param second 2つ目の設定。
 */
export function strictestDraft(
  first: ReviewDraft,
  second: ReviewDraft,
): ReviewDraft {
  return REVIEW_DRAFTS.indexOf(first) <= REVIEW_DRAFTS.indexOf(second)
    ? first
    : second;
}

/**
 * パッチ(GitHub が返す、ファイルごとの差分)から、レビューの行が付けられる行を集める。
 *
 * 差分の新しい側(`RIGHT`)の行で、追加した行と、前後の変わっていない行である。行の番号は、新しいファイルのものである。
 * 削除した行は、新しい側にないので、含めない。
 *
 * @param patch ファイルのパッチ。`@@ -a,b +c,d @@` で始まる塊が並ぶ。
 * @returns 新しい側の行の番号。
 */
export function patchLines(patch: string): ReadonlySet<number> {
  const lines = new Set<number>();
  let next = 0;
  const rows = patch.split("\n");
  // 最後の改行の後の空の行は、差分の行ではない。途中の空の行は、前の空白を失った、変わっていない行として数える。
  if (rows.at(-1) === "") rows.pop();
  for (const line of rows) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk !== null) {
      next = Number(hunk[1]);
      continue;
    }
    // 塊が始まる前の行と、「改行がない」の行は、行の番号を進めない。
    if (next === 0 || line.startsWith("\\") || line.startsWith("-")) continue;
    lines.add(next);
    next += 1;
  }
  return lines;
}

/** 指摘を、行のコメントにするか、本文に書くかの分け。`index` は、報告の指摘の並びの位置。 */
export type Placement = {
  readonly inline: readonly {
    readonly index: number;
    readonly path: string;
    readonly line: number;
  }[];
  readonly text: readonly number[];
};

/**
 * 指摘を、GitHub のパッチに照らして、行のコメントにするか、本文に書くかを分ける。
 *
 * 行のコメントにするのは、ファイルが差分にあり、行が差分の新しい側にあるものだけである。
 * ファイルが差分にないもの、行がないもの、行が差分の外のものは、本文に書く。
 * 行のコメントは、`MAX_REVIEW_INLINE_COMMENTS` 件までにする。超えた分は、本文に書く。
 * GitHub は、レビューに解決できないコメントが1つでもあると、レビュー全体を断る。そのため、確かでないものは、行のコメントにしない。
 *
 * @param findings 報告の指摘。
 * @param diff ファイルのパスから、新しい側の行の番号への写し。パッチを持たないファイルは、空の集まりで持つ。
 */
export function placeFindings(
  findings: readonly Pick<ReviewFinding, "path" | "line">[],
  diff: ReadonlyMap<string, ReadonlySet<number>>,
): Placement {
  const inline: { index: number; path: string; line: number }[] = [];
  const text: number[] = [];
  findings.forEach((finding, index) => {
    const { path, line } = finding;
    // PR 全体への指摘(パスがない)は、いつも本文に書く。
    const placeable =
      path !== null &&
      line !== null &&
      inline.length < MAX_REVIEW_INLINE_COMMENTS &&
      diff.get(path)?.has(line) === true;
    if (placeable) {
      inline.push({ index, path, line });
    } else {
      text.push(index);
    }
  });
  return { inline, text };
}

/** GitHub に渡した行のコメント1件が、どの指摘のものかの控え。渡した順に並べて持つ。 */
export type InlineFinding = Placement["inline"][number];

/** GitHub から読み戻した、書いたレビューの行のコメント1件。 */
export type ReadBackComment = {
  /** コメントの ID(GraphQL のノードの ID)。 */
  readonly nodeId: string;
  readonly path: string;
  /** コメントの本文。ファクトリーの印(`findingMarker`)を読むために持つ。 */
  readonly body: string;
};

/**
 * 読み戻した行のコメントを、渡した指摘に結ぶ。
 *
 * 結ぶのは、コメントの本文の印(`findingMarker`)と、パスだけで決める。行の番号と、並びは見ない。
 * 次をすべて満たすコメントだけを、印の位置の指摘に結ぶ。
 * - 印が、この投稿の ID を持つ
 * - 印の位置が、控えにある
 * - コメントのパスが、控えのその位置のパスと同じである
 * - 読み戻したコメントのうち、同じ位置を名乗るものが、ほかにない
 * 同じパスと行に、指摘が2つあっても、印の位置で見分けられる。
 * 印のない前の形のコメントは、結ばない。
 * 控えは、レビューの一覧から読み戻したコメントだけに照らす。ほかのレビューのコメントは、渡さない。
 *
 * @param plan 渡した行のコメントの控え。持たなければ null。
 * @param postId 投稿の記録の ID。
 * @param comments 読み戻したコメント。
 * @returns コメントの ID から、指摘の報告の中での位置への写し。結べないコメントは含まない。
 */
export function matchInlineComments(
  plan: readonly InlineFinding[] | null,
  postId: string,
  comments: readonly ReadBackComment[],
): ReadonlyMap<string, number> {
  const matched = new Map<string, number>();
  if (plan === null) return matched;
  const claims = comments.flatMap((comment) => {
    const marker = parseFindingMarker(comment.body);
    return marker !== null && marker.postId === postId
      ? [{ comment, index: marker.index }]
      : [];
  });
  const claimCounts = Map.groupBy(claims, (claim) => claim.index);
  for (const { comment, index } of claims) {
    const planned = plan.find((finding) => finding.index === index);
    if (
      planned !== undefined &&
      planned.path === comment.path &&
      claimCounts.get(index)?.length === 1
    ) {
      matched.set(comment.nodeId, index);
    }
  }
  return matched;
}

// 指摘の印の、ファクトリーが決める見出し。レビューコメントの慣習の前置きで、大文字を角括弧で囲む。
const LABEL_HEADINGS = {
  must: "[MUST]",
  nits: "[NITS]",
  imo: "[IMO]",
  q: "[Q]",
} as const satisfies Record<ReviewFinding["label"], string>;

/**
 * 指摘の1行目を作る。印の見出しと題である。
 *
 * レビューの本文と、行のコメントと、本文に書いた指摘への返信(`composeFindingAnswers`)が、同じ形で書く。
 *
 * @param label 指摘の印。
 * @param title 題。呼ぶ側が、1行の文(`inline`)にしたもの。空なら、印の見出しだけを書く。
 */
export function findingHeadline(
  label: ReviewFinding["label"],
  title: string,
): string {
  return title === ""
    ? `**${LABEL_HEADINGS[label]}**`
    : `**${LABEL_HEADINGS[label]}** ${title}`;
}

// 確かめた深さの行。`must` の指摘だけが持つ。推測の指摘を、再現した指摘と同じ確かさに見せないため。
function depthLine(depth: FindingDepth | null): readonly string[] {
  return depth === null ? [] : [`確認の深さ: ${FINDING_DEPTH_TEXTS[depth]}`];
}

/**
 * 行のコメントの全文を作る。1行目は、いつも `FACTORY_POST_MARKER` である。
 *
 * 行のコメントには、自動のレビューであることを伝える末尾の行(`reviewFooter`)を付けない。指摘のたびに出ると、うるさいため。レビューの本文が、その1行を持つ。
 * 印の見出しと投稿の印は、ファクトリーが決める。題と本文は、呼ぶ側が、`preparePostText` に通したものを渡す。
 * 2行目は、投稿と指摘の位置の印(`findingMarker`)である。エージェントが書いた文より前に置く。エージェントの文が、印を巻き込んだり、`suggestion` の囲みの中に入れたりしないため。
 * 3行目は、印の見出しと題である。`must` の指摘には、次の行に、確かめた深さを書く。空行を挟んで、本文を、エージェントが書いた Markdown のまま置く。引用にしない。
 * 最後に、確かめたことを、折りたたんで置く。直すかを決めるのに要るのは、起きることと直し方だからである。
 * 本文に、`suggestion` の囲みを書いてよい。コメントを付けた行を、囲みの中身に置き換える提案になる。囲みの中に、印は入らない。
 *
 * @param input `label` は指摘の印。`depth` は確かめた深さ。`title` は題で、1行。`body` は本文。`checked` は、確かめたこと。`postId` は、投稿の記録の ID。`index` は、指摘の、報告の中での位置。
 */
export function composeFindingComment(input: {
  readonly label: ReviewFinding["label"];
  readonly depth: ReviewFinding["depth"];
  readonly title: string;
  readonly body: string;
  readonly checked: readonly string[];
  readonly postId: string;
  readonly index: number;
}): string {
  return [
    FACTORY_POST_MARKER,
    findingMarker(input.postId, input.index),
    findingHeadline(input.label, input.title),
    ...depthLine(input.depth),
    ...(input.body === "" ? [] : ["", input.body]),
    ...foldedChecked(input.checked).flatMap((part) => ["", part]),
  ].join("\n");
}

// 確かめたことの折りたたみ。段落の並びで返す。項目がなければ空である。`title` は、折りたたみの題である。
// 項目は1行の文で、タグは文字にしてあるので、折りたたみを途中で閉じられない。
function foldedChecked(
  items: readonly string[],
  title = "確認したこと",
): string[] {
  return items.length === 0
    ? []
    : [
        `<details>\n<summary>${title}</summary>`,
        items.map((item) => `- ${item}`).join("\n"),
        "</details>",
      ];
}

/**
 * 本文に書く、行のコメントにしなかった指摘1件。
 *
 * `title` と `body` は、呼ぶ側が `preparePostText` に通したものである。`path` は、この Mac の名前を書き換えたもの(`preparePostPath`)である。
 */
type TextFinding = {
  readonly label: ReviewFinding["label"];
  readonly depth: ReviewFinding["depth"];
  readonly title: string;
  /** 指摘するファイルのパス。PR 全体への指摘は null。 */
  readonly path: string | null;
  readonly line: number | null;
  readonly body: string;
  /** 確かめたこと。1件が1行。 */
  readonly checked: readonly string[];
};

/** 元のタスクの修正に渡さずに、PR に残る指摘。 */
export type UnhandedFindings = {
  readonly count: number;
  readonly reason: HandoffRefusal;
};

/** レビューの本文に書く内容。エージェントの文は、すべて、`preparePostText` に通したものを渡す。 */
export type ReviewBodyInput = {
  /** レビューしたコミット。 */
  readonly headSha: string;
  /** コードを動かして確かめ始めたか。 */
  readonly executed: boolean;
  /** 動かす段階を終えたレビューが、この PR のコードかテストを動かしたか。答えのない報告は null(`ReviewReport`)。 */
  readonly ranPrCode: boolean | null;
  /** 読むだけの方式か。真なら、その理由(`readOnlyReason`)と、次にすることを、本文に書く。 */
  readonly readOnly: boolean;
  /** 読むだけにした理由。理由を記録する前のレビューと、読むだけでないレビューは null。 */
  readonly readOnlyReason: ReadOnlyReason | null;
  /** コードを動かさなかった理由。なければ null。 */
  readonly stopReason: string | null;
  /** レビューの後に、PR の先頭が動いたか。 */
  readonly moved: boolean;
  /** レビューを始めたときの CI に、失敗したチェックがあったか。 */
  readonly ciFailed: boolean;
  /** 概要。 */
  readonly summary: string;
  /**
   * 再レビューが、前の指摘ごとに出した結果。`total` は、前のレビューの指摘の数である。
   *
   * 前のレビューがないか、指摘がないか、結果を言えない報告なら null。
   */
  readonly previous: {
    readonly total: number;
    readonly verdicts: readonly FindingVerdict[];
  } | null;
  /** 確かめたこと。1件が1行で、折りたたんで出す。 */
  readonly checked: readonly string[];
  /** 確かめていないこと。1件が1行で、箇条書きにする。 */
  readonly unverified: readonly string[];
  /**
   * PR が変えたファイルのうち、ファクトリーが差分を終わりまで返していないもの。1件が1行で、パスをコードの範囲に入れて書く。
   * エージェントの自己申告ではなく、実行の記録から数えたもの(`unreadFilesOf`)。数えられなかったときと、すべて返したときは空。
   */
  readonly unreadFiles: readonly string[];
  /** 報告が揃っているか。見出しと、指摘がないと言えるかを決める。 */
  readonly completion: ReviewCompletion;
  /** 報告のすべての指摘の印。行のコメントにしたものも、本文に書くものも含む。 */
  readonly labels: readonly FindingLabel[];
  /** 本文に書く、行のコメントにしなかった指摘。 */
  readonly findings: readonly TextFinding[];
  /** 行のコメントにした指摘の数。本文に、件数だけを書く。 */
  readonly inlineCount: number;
  /** 自動の修正に渡さずに残る指摘の件数と理由。渡すか、まだ決まらないか、指摘がないなら null。 */
  readonly unhanded: UnhandedFindings | null;
  readonly postId: string;
};

/**
 * レビューの本文の全文を作る。1行目は、いつも `FACTORY_POST_MARKER`、最後の行は、いつも `reviewFooter` である。
 *
 * 枠は、ファクトリーが決める。次の順に並べる。段落の間は、空行を1つ挟む。
 * 1. 見えない印と、投稿の印(`reviewMarker`)。エージェントが書いた文より前に置く。エージェントの文が、印を巻き込まないため
 * 2. 見出し(`headline`)。読む人が次にすることを、1行で言う
 * 3. 概要
 * 4. 前の指摘の結果(再レビューだけ)と、指摘の件数。前の指摘は、件数だけを書く。残っているものは、今回の指摘として、もう一度書いてあるため。行のコメントは、GitHub が本文のすぐ下に並べるので、件数だけを書く
 * 5. 断り: 自動の修正に渡さなかった指摘の件数と理由、PR が動いたこと、コードを動かさなかったか途中で止めたこと、動かせたが動かさずに終えたこと。結論の重みが変わるので、折りたたまない
 * 6. コードを動かさなかったか、途中で止めた理由(あるときだけ)
 * 7. 確かめていないこと。GitHub の `IMPORTANT` の囲みに入れる。続けて、差分を読まなかったファイル(あるときだけ)。GitHub の `WARNING` の囲みに入れる
 * 8. 行のコメントにしなかった指摘。前の囲みと、後ろの折りたたみと見分けられるよう、小さな見出しを付ける。1件ごとに、1行目は印と題(`**[IMO]** 題`)、2行目は場所(`` `path:line` ``。PR 全体への指摘は、場所の行を書かない)、空行を挟んで本文
 * 9. 省いた指摘の件数
 * 10. 確かめたこと。折りたたむ。指摘の「確かめたこと」のすぐ下に並ぶことがあるので、レビュー全体のことだと、題に書く
 * 11. 自動のレビューであることと、対象のコミットを伝える、小さな1行(`reviewFooter`)
 * エージェントの文は、`preparePostText` が、閉じていない囲みを閉じ、HTML のタグを文字にしてあるので、後ろの段落と折りたたみを巻き込まない。
 * エージェントの文と文の間には、ファクトリーが書く、字下げのない行が入る。前の文が、箇条書きや引用で終わっても、後ろの文を、その続きに読ませないため。
 * 段落は、エージェントが書いた Markdown を、そのまま置く。囲みと折りたたみに入れるのは、1件が1行の欄だけである。
 * 長さが上限(`REVIEW_BODY_MAX_LENGTH`)を超えるときは、行のコメントにしなかった指摘を、後ろから落とし、落とした件数を書く。
 *
 * @param input 本文に書く内容。
 */
export function composeReviewBody(input: ReviewBodyInput): string {
  let kept = input.findings.length;
  let body = buildBody(input, kept);
  while (body.length > REVIEW_BODY_MAX_LENGTH && kept > 0) {
    kept -= 1;
    body = buildBody(input, kept);
  }
  return body;
}

/**
 * レビューの本文の最後に置く、自動のレビューであることと、対象のコミットを伝える1行。小さな文字で出る。
 *
 * エージェントの文は、HTML のタグを文字にして書くので、この行を偽造できない。
 * コミットは、コードの範囲に入れず、40桁のまま書く。GitHub が、短いリンクにするためである。
 * 動かして確かめたことは、ここに書く。答えのない古い報告(`ranPrCode` が null)は、動かし始めたかだけで決める。動かさなかったことと途中で止めたことは、結論の近くに書く(`notes`)ので、ここには書かない。
 *
 * @param input レビューしたコミットと、コードを動かし始めたか、実際に動かしたか、動かさなかったか途中で止めた理由。
 */
export function reviewFooter(
  input: Pick<
    ReviewBodyInput,
    "headSha" | "executed" | "ranPrCode" | "stopReason"
  >,
): string {
  const parts = [
    `${APP_NAME} による自動レビュー`,
    ...(input.executed && input.stopReason === null && input.ranPrCode !== false
      ? ["コードを動かして確認"]
      : []),
    `対象 ${input.headSha}`,
  ];
  return `<sub>${parts.join(" ・ ")}</sub>`;
}

function countLabel(input: ReviewBodyInput, label: FindingLabel): number {
  return input.labels.filter((each) => each === label).length;
}

// 指摘がないと言えるか。揃っていない報告は、指摘が空でも、言えない。
function hasNoFinding(input: ReviewBodyInput): boolean {
  return input.completion === "complete" && input.labels.length === 0;
}

// 「つ」で数えられるのは、9 までである。
function countOfPoints(count: number): string {
  return count < 10 ? `${count}つ` : `${count}件`;
}

/**
 * 前の指摘のうち、片づいたと言えないものの数を答える。残っているものと、結果のないものである。
 *
 * @param previous 前の指摘の結果。なければ null。
 * @returns 片づいたと言えない指摘の数。前の指摘の結果がなければ 0。
 */
export function openPreviousCount(
  previous: ReviewBodyInput["previous"],
): number {
  if (previous === null) return 0;
  const settled = previous.verdicts.filter((verdict) =>
    SETTLING_VERDICTS.includes(verdict),
  );
  return previous.total - settled.length;
}

// 見出し。読む人が次にすることを、上から順に当てはめて、1つだけ言う。
// 承認はしないので(`COMMENT` のレビューだけを書く)、マージしてよいとは言わない。
function headline(input: ReviewBodyInput): string {
  const must = countLabel(input, "must");
  if (must > 0) return `🛑 マージ前に直す点が${must}件あります`;
  if (input.ciFailed) return "❌ CI が失敗しています";
  if (input.completion === "stopped") {
    return "⚠️ レビューを最後まで終えていません";
  }
  if (input.completion === "partial") {
    return "⚠️ レビューの報告が一部欠けています";
  }
  // 残っている前の指摘は、ふつうは今回の指摘にも書いてある。今回の指摘が1件もないときだけ、見てほしい点に数える。「指摘はありません」と、残っている指摘を、並べて書かないため。
  const open =
    input.labels.length === 0 ? openPreviousCount(input.previous) : 0;
  // 差分を読まなかったファイルは、ファイルの数によらず、1つの点に数える。
  const points =
    countLabel(input, "q") +
    input.unverified.length +
    open +
    (input.unreadFiles.length > 0 ? 1 : 0);
  if (points > 0) {
    return `👀 マージ前に見てほしい点が${countOfPoints(points)}あります`;
  }
  // 古い版についての結論を、今の PR への良い知らせとして読ませない。
  if (input.moved) return "⚠️ レビューの後に PR が更新されました";
  // 断り(`notes`)が、人に確かめるよう求める。見出しだけを読む人にも、残った指摘に気づかせる。
  if (input.unhanded !== null) {
    return `👀 自動の修正に渡していない指摘が${input.unhanded.count}件あります`;
  }
  return input.labels.length > 0
    ? "✅ マージを止める指摘はありません"
    : "✅ 指摘はありません";
}

// 前の指摘の結果を、件数で言うときの呼び方。並べる順である。
const PREVIOUS_RESULTS: readonly {
  readonly name: string;
  readonly verdicts: readonly FindingVerdict[];
}[] = [
  { name: "直った", verdicts: ["fixed"] },
  { name: "質問が解けた", verdicts: ["answered"] },
  { name: "見送りに同意した", verdicts: ["decline_accepted"] },
  { name: "取り下げた", verdicts: ["withdrawn"] },
  { name: "残っている", verdicts: ["not_fixed", "decline_rejected"] },
];

// 前の指摘の結果の文。結果を書かなかった指摘は、片づいたと読まれないよう、確かめていないものとして数える。
function previousSentence(
  previous: NonNullable<ReviewBodyInput["previous"]>,
): string {
  const { total, verdicts } = previous;
  if (
    verdicts.length === total &&
    verdicts.every((verdict) => verdict === "fixed")
  ) {
    return `前の指摘${total}件は、${total === 1 ? "" : "すべて"}直りました。`;
  }
  const counts = [
    ...PREVIOUS_RESULTS.map(({ name, verdicts: names }) => ({
      name,
      count: verdicts.filter((verdict) => names.includes(verdict)).length,
    })),
    { name: "確認していない", count: total - verdicts.length },
  ]
    .filter(({ count }) => count > 0)
    .map(({ name, count }) => `${name}${count}件`)
    .join("、");
  return `前の指摘${total}件の結果は、${counts}です。`;
}

// 前の指摘の結果と、指摘の件数の行。1つの段落にする。
function countLine(input: ReviewBodyInput): string[] {
  const written = [
    ...(input.previous === null ? [] : [previousSentence(input.previous)]),
    ...countSentence(input),
  ];
  return written.length === 0 ? [] : [written.join("")];
}

// 指摘の件数の文。見出しが同じことを言うときと、指摘がないと言えないときは、書かない。
// 前の指摘の結果に続けるときは、前の指摘と混ざらないよう、今回のものだと言う。
function countSentence(input: ReviewBodyInput): string[] {
  const total = input.labels.length;
  if (total === 0) {
    return hasNoFinding(input) &&
      (input.ciFailed ||
        input.moved ||
        input.unverified.length > 0 ||
        input.unreadFiles.length > 0)
      ? [
          input.previous === null
            ? "指摘はありません。"
            : "新しい指摘はありません。",
        ]
      : [];
  }
  const counts = FINDING_LABELS.map((label) => ({
    label,
    count: countLabel(input, label),
  }))
    .filter(({ count }) => count > 0)
    .map(({ label, count }) => `${label.toUpperCase()} が${count}件`)
    .join("、");
  return [
    `${input.previous === null ? "" : "今回の"}指摘は、${counts}です${placeNote(input.inlineCount, total)}。`,
  ];
}

// 指摘をどこに書いたか。すべて本文にあるときは、すぐ下に見えるので、書かない。
function placeNote(inlineCount: number, total: number): string {
  if (inlineCount === 0) return "";
  return inlineCount === total
    ? "（行コメント）"
    : `（行コメント${inlineCount}件、本文${total - inlineCount}件）`;
}

// 指摘の場所の行。パスは、コードの範囲に入れる。PR 全体への指摘(パスがない)は、場所の行を持たない。
function findingPlace(finding: TextFinding): string[] {
  if (finding.path === null) return [];
  return [
    codeSpan(
      finding.line === null ? finding.path : `${finding.path}:${finding.line}`,
    ),
  ];
}

/**
 * コードを動かす段階を終えたが、この PR のコードもテストも動かさなかったレビューの文。
 *
 * `afktory show` の文(`src/shared/review-report-text.ts` の `reviewModeText`)と同じ文にする。画面には、この文を出さない。
 */
export const REVIEW_NOT_RUN_TEXT =
  "コードは動かせましたが、動かさずに終えました。";

const RELABEL_TEXT =
  "PR のラベルを付け直すと、コードを動かせるレビューを、もう一度始めます。";

// 読むだけにした理由ごとの文。ラベルの付け直しで変わるものには、そのことを添える。
const READ_ONLY_TEXTS: Readonly<Record<ReadOnlyReason, string>> = {
  other_author: "ラベルを付けた人が書いた PR ではないためです。",
  fork: "フォークから出した PR のためです。",
  label_read_late: `ラベルを付けてから読むまでに${REVIEW_CONSENT_WINDOW_MS / 60_000}分を過ぎ、どのコミットへの依頼か分からなかったためです。${RELABEL_TEXT}`,
  head_moved: `ラベルを付けた後に、PR の先頭が動いたためです。${RELABEL_TEXT}`,
  others_reply: `ほかの人の返信を受けて始めたレビューのためです。${RELABEL_TEXT}`,
  model_only_reads:
    "レビューに使う GPT のモデルでは、このリポジトリのコードをまだ動かせないためです。",
};

function readOnlyText(reason: ReadOnlyReason | null): string {
  const why =
    reason === null
      ? "この PR は、コードを動かす条件を満たしていません。"
      : READ_ONLY_TEXTS[reason];
  return `コードは動かさず読んだだけです。${why}`;
}

// 結論の重みを変える断り。読むだけの方式は、その理由を添える。条件は、利用者の案内(`docs/reference/pull-request-reviews.md`)にある。
// 理由(`stopReason`)は、エージェントが書いた文を含むので、この行に混ぜず、次の節に書く(`reasonSection`)。
function notes(input: ReviewBodyInput): string[] {
  const written: string[] = [];
  if (input.unhanded !== null) {
    const { count, reason } = input.unhanded;
    written.push(
      `指摘${count}件は、自動の修正に渡していません。理由: ${HANDOFF_REFUSAL_REASONS[reason]}。マージの前に、人が確認してください。`,
    );
  }
  if (input.moved) {
    written.push(
      "レビューした後に PR の先頭が動きました。このレビューは、最後の行に書いた対象のコミットについてのものです。",
    );
  }
  if (!input.executed) {
    written.push(
      input.readOnly
        ? readOnlyText(input.readOnlyReason)
        : "コードは動かさず読んだだけです。",
    );
  } else if (input.stopReason !== null) {
    written.push("コードを動かして確認している途中で、止めました。");
  } else if (input.ranPrCode === false) {
    written.push(REVIEW_NOT_RUN_TEXT);
  }
  return written.length === 0 ? [] : [written.join("\n")];
}

// コードを動かさなかったか、途中で止めた理由の節。
function reasonSection(stopReason: string, executed: boolean): string {
  const heading = executed ? "途中で止めた理由" : "コードを動かさなかった理由";
  return `${heading}（エージェントが書いた文）:\n\n${stopReason}`;
}

/** レビューの本文に、パスを並べる、差分を読まなかったファイルの件数の上限。超えた分は、件数だけを書く。 */
export const UNREAD_FILES_SHOWN = 30;

// 差分を読まなかったファイルの節。パスは、PR を書いた人が決めた文なので、コードの範囲に入れる。
function unreadSection(files: readonly string[]): string {
  const shown = files.slice(0, UNREAD_FILES_SHOWN);
  const omitted = files.length - shown.length;
  return [
    "> [!WARNING]",
    `> このレビューは、PR で変わったファイルのうち${files.length}件の差分を読んでいません。ファクトリーが、差分を返した記録から数えました。`,
    ...shown.map((file) => `> - ${codeSpan(file)}`),
    ...(omitted > 0 ? [`> - ほか${omitted}件`] : []),
  ].join("\n");
}

function buildBody(input: ReviewBodyInput, kept: number): string {
  const sections: string[] = [
    `${FACTORY_POST_MARKER}\n${reviewMarker(input.postId)}`,
    `## ${headline(input)}`,
    input.summary,
    ...countLine(input),
    ...notes(input),
  ];
  if (input.stopReason !== null) {
    // エージェントが書いた文を、2つ続けて置かない。前の文が、箇条書きや引用で終わると、後ろの文の字下げが、その続きに読まれて、後ろの文のコードが、地の文になる。
    // 理由の前には、ファクトリーが書く、字下げのない見出しの行を挟む。
    sections.push(reasonSection(input.stopReason, input.executed));
  }
  if (input.unverified.length > 0) {
    sections.push(
      [
        "> [!IMPORTANT]",
        "> AI では確認できなかった点です。",
        ...input.unverified.map((item) => `> - ${item}`),
      ].join("\n"),
    );
  }
  if (input.unreadFiles.length > 0) {
    sections.push(unreadSection(input.unreadFiles));
  }
  const shown = input.findings.slice(0, kept);
  if (shown.length > 0) {
    sections.push(
      input.inlineCount === 0 ? "### 指摘" : "### 行コメントのほかの指摘",
    );
  }
  for (const finding of shown) {
    sections.push(
      [
        findingHeadline(finding.label, finding.title),
        ...findingPlace(finding),
        ...depthLine(finding.depth),
        ...(finding.body === "" ? [] : ["", finding.body]),
        ...foldedChecked(finding.checked).flatMap((part) => ["", part]),
      ].join("\n"),
    );
  }
  const omitted = input.findings.length - shown.length;
  if (omitted > 0) {
    sections.push(
      `長いため${omitted}件の指摘を省きました。続きはファクトリーの画面で読めます。`,
    );
  }
  return [
    ...sections,
    ...foldedChecked(input.checked, "レビュー全体で確認したこと"),
    reviewFooter(input),
  ].join("\n\n");
}

/**
 * コミットステータスの説明を作る。コミットの SHA は、短くして書く。
 *
 * @param headSha ステータスを付けるコミット。
 */
export function statusDescription(headSha: string): string {
  return `指摘はありません (${headSha.slice(0, SHORT_SHA_LENGTH)})`;
}

/**
 * 成功のステータスを書き換える、保留のステータスの説明を作る。コミットの SHA は、短くして書く。
 *
 * @param headSha ステータスを付けるコミット。
 */
export function pendingStatusDescription(headSha: string): string {
  return `指摘があります (${headSha.slice(0, SHORT_SHA_LENGTH)})`;
}

/**
 * GitHub が返した、書いたレビューの URL を、記録に残してよいかを決める。
 *
 * 同じリポジトリの PR を指す、`https://github.com/` の URL だけを通す。ほかは null にして、画面にリンクを出さない。
 *
 * @param url GitHub が返した URL。
 * @param repository レビューしたリポジトリの正式な表記。
 * @returns 通した URL。通さなければ null。
 */
export function trustedReviewUrl(
  url: string,
  repository: string,
): string | null {
  if (!isFullName(repository)) return null;
  const prefix = `https://github.com/${repository}/pull/`.toLowerCase();
  if (!url.toLowerCase().startsWith(prefix)) return null;
  return /^\d+#pullrequestreview-\d+$/.test(url.slice(prefix.length))
    ? url
    : null;
}
