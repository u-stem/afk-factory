// GitHub への投稿(レビューと返信)が共有する、試し直しの決まり。
// 状態の遷移と、記録を扱ってよいかの決めは、`post-transition.ts` に置く。

/**
 * 投稿する対象にする長さ(ミリ秒)。レビューの実行が終わってからと、返信の実行が終わってからで、同じ長さにする。レビューの引き継ぎ、再レビュー、スレッドの解決も、この期間を「投稿と同じ期間」として使う。
 *
 * 過ぎたものは、投稿せずに、期間を過ぎたことを記録する。止まっていた後に、古いレビューと返信を今さら書かないため。
 * 設定にはしない。
 */
export const POST_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

/** 確かに断られた投稿を試し直す回数の上限(最初の1回を含む)。 */
export const MAX_POST_ATTEMPTS = 3;

/** 確かに断られた投稿を、試し直すまで待つ長さ(ミリ秒)。 */
export const POST_RETRY_DELAY_MS = 5 * 60 * 1000;

/** 投稿を始めた印から、結果が分からないものとみなすまでの長さ(ミリ秒)。gh の時間切れより十分に長くする。 */
export const STALE_POSTING_MS = 15 * 60 * 1000;

/**
 * 確かに書かれていない失敗の理由。結果が分からない失敗(`unknown_outcome`)は、含まない。
 *
 * - `rejected`: GitHub か gh が、確かに断った。何も書かれていない。数回まで試し直す
 * - `rate_limited`: GitHub の回数の上限に当たった。何も書かれていない。試す回数に数えず、間を空けて試し直す
 */
export const NOT_WRITTEN_REASONS = ["rejected", "rate_limited"] as const;

/** 投稿が失敗した理由。`unknown_outcome` は、書かれたか分からないこと。 */
export type PostFailureReason =
  (typeof NOT_WRITTEN_REASONS)[number] | "unknown_outcome";

/**
 * 確かに書かれていない失敗の理由かを答える。結果が分からない失敗(`unknown_outcome`)は、含まない。
 *
 * @param reason 失敗の理由。
 */
export function isNotWrittenReason(reason: string | null): boolean {
  return NOT_WRITTEN_REASONS.some((candidate) => candidate === reason);
}

/**
 * 失敗した記録を、待つ長さと回数の上限の点から、試し直してよいかを答える。
 *
 * 待つ長さ(`POST_RETRY_DELAY_MS`)が過ぎていることが、いつも要る。
 * 回数の上限(`MAX_POST_ATTEMPTS`)の中でだけ試し直せる。回数の上限に当たった(`rate_limited`)記録は、回数に数えていないので、上限なしで試し直せる。
 * 失敗の種類が、試し直してよい種類かは、呼ぶ側が決める。レビューの投稿、返信の投稿、スレッドの解決で、決めが違うため。
 *
 * @param failure 失敗の記録。`updatedAt` は、失敗を書いた時刻。
 * @param now 今の時刻。
 */
export function canRetryAfterFailure(
  failure: {
    readonly reason: string | null;
    readonly attempts: number;
    readonly updatedAt: Date;
  },
  now: Date,
): boolean {
  return (
    now.getTime() - failure.updatedAt.getTime() >= POST_RETRY_DELAY_MS &&
    (failure.reason === "rate_limited" || failure.attempts < MAX_POST_ATTEMPTS)
  );
}

/**
 * 投稿を始める(書く権利を取る)ときの、試した回数を返す。GitHub を呼ぶ前に、1を足す。
 *
 * @param attempts 始める前の回数。記録がなければ 0。
 */
export function attemptsAfterBegin(attempts: number): number {
  return attempts + 1;
}

/**
 * 投稿の失敗を書いた後の、試した回数を返す。
 *
 * 投稿を始めるとき(`attemptsAfterBegin`)に、回数に1を足してある。GitHub に書かれていないと確かな失敗は、その1を戻す。
 * - `rate_limited`: GitHub の回数の上限に当たった。書かれていない
 * - `uncounted`: ファクトリーの都合(書く数の上限)で、書き直しを見送った。GitHub が断った回数に含めない
 * 断られた(`rejected`)失敗と、結果が分からない(`unknown_outcome`)失敗は、数える。
 *
 * @param attempts 始めるときに1を足した後の回数。
 * @param reason 失敗の種類。
 * @param options `uncounted` が真なら、理由に関わらず、数えない。
 * @returns 失敗を書いた後の回数。0 を下回らない。
 */
export function attemptsAfterPostFailure(
  attempts: number,
  reason: PostFailureReason,
  options?: { readonly uncounted: boolean },
): number {
  return reason === "rate_limited" || options?.uncounted === true
    ? attemptsAfterRelease(attempts)
    : attempts;
}

/**
 * 呼ばずに、書く権利を返したときの、試した回数を返す。始めるときに足した1を戻す。
 *
 * @param attempts 始めるときに1を足した後の回数。
 * @returns 戻した後の回数。0 を下回らない。
 */
export function attemptsAfterRelease(attempts: number): number {
  return Math.max(attempts - 1, 0);
}

/**
 * スレッドの解決の失敗が、試した回数に足す数を返す。
 *
 * 解決は、試した後に、失敗を書くときだけ数える。投稿(`attemptsAfterPostFailure`)と違い、始めるときには足さない。
 * 数えない失敗は、`rate_limited`(GitHub の回数の上限)と、`unread_reply`(読んでいない返信を待つ。まだ試していない)である。
 *
 * @param reason 解決の失敗の種類。
 * @returns 回数に足す数。数えなければ 0。
 */
export function resolveFailureCount(
  reason: PostFailureReason | "unread_reply",
): 0 | 1 {
  return reason === "rate_limited" || reason === "unread_reply" ? 0 : 1;
}
