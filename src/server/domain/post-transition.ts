// GitHub への投稿の記録が、どの状態からどの状態へ動けるかの表と、記録を扱ってよいかの決め。
// レビューの投稿(`pull_request_review_posts`)と、返信の投稿(`github_posts`)を、並べて置く。違いは、理由を添える。
// 保存先は、この表の `from` の状態の行にだけ書く。表にない動きを、保存先が足さない。
// `to` の状態も、保存先と port が型(`ReviewPostTarget` など)か値で表から読む。表にない状態を書くと、型の誤りになる。

import {
  isReplyPostDue,
  type ReplyPost,
  type ReplyPostState,
  type ThreadResolve,
  type ThreadResolveState,
} from "@/server/domain/github-reply";
import { isNotWrittenReason } from "@/server/domain/post-attempt";
import {
  isReviewPostDue,
  type ReviewPost,
  type ReviewPostState,
} from "@/server/domain/review-post";

/** 記録がないこと。動きの出発点にも、行き先にもなる。 */
export const NO_POST = "none";

type Transition<State extends string> = {
  /** この動きを書いてよい、今の状態。 */
  readonly from: readonly (State | typeof NO_POST)[];
  /** 書いた後の状態。 */
  readonly to: readonly (State | typeof NO_POST)[];
};

/**
 * レビューの投稿の、状態の動き。キーは、保存先の操作の名前(`ReviewPostStore`)である。
 *
 * レビューは、投稿ごとの印(`reviewMarker`)を本文に持つので、書かれたかを、あとで GitHub を読んで確かめられる。
 * そのため、結果が分からない記録(`unknown`)を残し、確かめる動き(`confirmAbsent`、`expireUnknown`)を持つ。返信との違いは、下の各行に書く。
 */
export const REVIEW_POST_TRANSITIONS = {
  // 書く権利を取る。結果が分からない記録(`unknown`)は取れない。先に `confirmAbsent` で、書かれていないと確かめる。
  // 違い: 待つ状態(`waiting_pending_review`)は、レビューだけが持つ。GitHub は、1人に1つの PR につき1つの未送信のレビューしか許さないため。
  begin: {
    from: [NO_POST, "waiting_pending_review", "failed"],
    to: ["posting"],
  },
  // GitHub を呼ばずに、止めたか、投稿しなかったか、待つと決める。書かれていないと言える記録だけを書き換える。
  settle: {
    from: [NO_POST, "waiting_pending_review", "failed"],
    to: ["held", "skipped", "waiting_pending_review"],
  },
  // 書けたことを書く。結果が分からない記録も、あとで書かれたと確かめれば、書ける。
  // 違い: 返信は、書かれたと確かめられないので、`posting` からだけである。
  complete: {
    from: ["posting", "unknown"],
    to: ["posted", "posted_draft"],
  },
  // 失敗を書く。結果が分からない失敗(`unknown_outcome`)は、`failed` ではなく `unknown` に書く。
  // 違い: 返信は、結果が分からない失敗も `failed` に書く(`unknown_outcome`)。
  fail: { from: ["posting"], to: ["failed", "unknown"] },
  // 呼ばずに、書く権利を返す。未送信のレビューが既にあると、GitHub が断ったとき。
  // 違い: 返信は、待たないので、持たない。
  release: { from: ["posting"], to: ["waiting_pending_review"] },
  // 書き込みの途中のまま止まった記録を、結果が分からないものにする。
  // 違い: 本文の印で、書かれたかをあとで確かめられるので、`unknown` にして、確かめる。返信は、確かめられないので、終わりにする。
  abandonStale: { from: ["posting"], to: ["unknown"] },
  // GitHub を読んで、書かれていないと確かめた。確かに断られた失敗として、試し直す。回数は、そのままにする。
  confirmAbsent: { from: ["unknown"], to: ["failed"] },
  // 期間を過ぎて、もう確かめない。状態は変えず、理由だけを書き換える(`unknown_expired`)。
  expireUnknown: { from: ["unknown"], to: ["unknown"] },
  // 下書きを、人が送った。
  markDraftSubmitted: { from: ["posted_draft"], to: ["posted"] },
  // 下書きを、人が捨てた。
  markDraftDiscarded: { from: ["posted_draft"], to: ["discarded"] },
  // 人が頼んだので、投稿しなかった記録を消して、書き直す。理由が、頼めばよいものの記録だけである(`isRequestableSkip`)。
  requestPost: { from: ["skipped"], to: [NO_POST] },
} as const satisfies Record<string, Transition<ReviewPostState>>;

/**
 * 返信の投稿の、状態の動き。キーは、保存先の操作の名前(`ReplyPostStore`)である。
 * `begin` は、保存先では `beginAll`(1つのコメントの対象を、まとめて1つのトランザクションで取る)である。
 *
 * 返信は、共通の印(`FACTORY_POST_MARKER`)だけを持ち、投稿ごとには見分けられない。書かれたかを、あとで確かめられない。
 * そのため、結果が分からない記録は、`failed` の `unknown_outcome` として残し、動かさない。試し直さない。
 */
export const REPLY_POST_TRANSITIONS = {
  // 書く権利を取る。結果が分からない失敗(`unknown_outcome`)は、書かれているかもしれないので、取れない。
  // 保存先は、作業項目が消されていないことも確かめる。レビューと同じである。
  // 違い: リポジトリが登録されているかは、確かめない。返信は、いまのところ、登録を外した後も書く。
  begin: { from: [NO_POST, "failed"], to: ["posting"] },
  // GitHub を呼ばずに、止めたか、投稿しなかったと決める。書かれていないと言える記録だけを書き換える(`isNotWrittenReason`)。
  settle: { from: [NO_POST, "failed"], to: ["held", "skipped"] },
  // 書けたことを書く。
  complete: { from: ["posting"], to: ["posted"] },
  // 失敗を書く。結果が分からない失敗も、ここに書く(`unknown_outcome`)。
  fail: { from: ["posting"], to: ["failed"] },
  // 書き込みの途中のまま止まった記録を、結果が分からない失敗(`unknown_outcome`)にする。確かめられないので、終わりである。
  abandonStale: { from: ["posting"], to: ["failed"] },
} as const satisfies Record<string, Transition<ReplyPostState>>;

/**
 * スレッドの解決の記録(`github_posts` の `resolve_*` の列)の、状態の動き。返信を投稿した(`posted`)行に書く。
 *
 * 解決は、重ねても何も変わらないので、結果が分からない失敗(`unknown_outcome`)も、試し直す。
 * 解決した、解決しなかったは、書き換えない。
 */
export const THREAD_RESOLVE_TRANSITIONS = {
  write: {
    from: [NO_POST, "failed"],
    to: ["resolved", "skipped", "failed"],
  },
} as const satisfies Record<string, Transition<ThreadResolveState>>;

/**
 * レビューの投稿の動き(`REVIEW_POST_TRANSITIONS`)の、書いた後の状態の型。
 * 保存先と port が、書く状態をこの型で受ける。表にない状態は、型の誤りになる。
 */
export type ReviewPostTarget<
  Operation extends keyof typeof REVIEW_POST_TRANSITIONS,
> = (typeof REVIEW_POST_TRANSITIONS)[Operation]["to"][number];

/** 返信の投稿の動き(`REPLY_POST_TRANSITIONS`)の、書いた後の状態の型。 */
export type ReplyPostTarget<
  Operation extends keyof typeof REPLY_POST_TRANSITIONS,
> = (typeof REPLY_POST_TRANSITIONS)[Operation]["to"][number];

/** スレッドの解決の動き(`THREAD_RESOLVE_TRANSITIONS`)の、書いた後の状態の型。 */
export type ThreadResolveTarget<
  Operation extends keyof typeof THREAD_RESOLVE_TRANSITIONS,
> = (typeof THREAD_RESOLVE_TRANSITIONS)[Operation]["to"][number];

/**
 * 動きの出発点から、記録がないこと(`NO_POST`)を除く。保存先が、状態の列で行を探すときに使う。
 *
 * @param from 動きの出発点(`from`)。
 */
export function recordedStates<State extends string>(
  from: readonly (State | typeof NO_POST)[],
): readonly Exclude<State, typeof NO_POST>[] {
  return from.filter(
    (state): state is Exclude<State, typeof NO_POST> => state !== NO_POST,
  );
}

// 記録の状態が、動きの出発点に入っているか。記録がなければ `NO_POST` で見る。
function startsFrom(
  from: readonly string[],
  post: { readonly state: string } | null,
): boolean {
  return from.includes(post === null ? NO_POST : post.state);
}

/**
 * レビューの投稿が、書く権利を渡してよい記録かを答える。この回で扱うか(`isReviewPostDue`)とは、別の問いである。
 *
 * 表(`REVIEW_POST_TRANSITIONS.begin`)の出発点で、扱う記録だけである。
 * 結果が分からない記録(`unknown`)は、扱うが、権利は渡さない。先に書かれていないと確かめる(`confirmAbsent`)。
 *
 * @param post 投稿の記録。なければ null。
 * @param now 今の時刻。
 */
export function canBeginReviewPost(
  post: ReviewPost | null,
  now: Date,
): boolean {
  return (
    startsFrom(REVIEW_POST_TRANSITIONS.begin.from, post) &&
    isReviewPostDue(post, now)
  );
}

/**
 * レビューの投稿の記録を、GitHub を呼ばずに決めた結果で、書き換えてよいかを答える。
 *
 * 書かれていないと言える記録(なしか、待っているか、確かに書かれていない失敗)だけである。
 * 結果が分からない記録は、書かれているかもしれないので、書き換えない。待つ長さと回数は、見ない。扱うか(`isReviewPostDue`)は、呼ぶ側が先に決める。
 *
 * @param post 投稿の記録。状態だけを見る。なければ null。
 */
export function canSettleReviewPost(
  post: Pick<ReviewPost, "state"> | null,
): boolean {
  return startsFrom(REVIEW_POST_TRANSITIONS.settle.from, post);
}

/**
 * 返信の投稿が、書く権利を渡してよい記録かを答える。この回で扱うか(`isReplyPostDue`)とは、別の問いである。
 *
 * 表(`REPLY_POST_TRANSITIONS.begin`)の出発点で、扱う記録だけである。今は、扱う記録と同じである。
 * 結果が分からない失敗(`unknown_outcome`)は、扱わず、権利も渡さない。
 *
 * @param post 投稿の記録。なければ null。
 * @param now 今の時刻。
 */
export function canBeginReplyPost(post: ReplyPost | null, now: Date): boolean {
  return (
    startsFrom(REPLY_POST_TRANSITIONS.begin.from, post) &&
    isReplyPostDue(post, now)
  );
}

/**
 * 返信の投稿の記録を、GitHub を呼ばずに決めた結果で、書き換えてよいかを答える。
 *
 * 書かれていないと言える記録(なしか、確かに書かれていない失敗)だけである。
 * 結果が分からない失敗(`unknown_outcome`)は、書かれているかもしれないので、書き換えない。待つ長さと回数は、見ない。
 *
 * @param post 投稿の記録。なければ null。
 */
export function canSettleReplyPost(
  post: Pick<ReplyPost, "state" | "reason"> | null,
): boolean {
  return (
    startsFrom(REPLY_POST_TRANSITIONS.settle.from, post) &&
    (post === null || isNotWrittenReason(post.reason))
  );
}

/**
 * スレッドの解決の結果を、書いてよいかを答える。
 *
 * 試していない(なし)か、解決できなかった(`failed`)ときだけである。解決した、解決しなかったは、書き換えない。
 *
 * @param resolve 解決の記録。状態だけを見る。まだ試していなければ null。
 */
export function canWriteThreadResolve(
  resolve: Pick<ThreadResolve, "state"> | null,
): boolean {
  return startsFrom(THREAD_RESOLVE_TRANSITIONS.write.from, resolve);
}
