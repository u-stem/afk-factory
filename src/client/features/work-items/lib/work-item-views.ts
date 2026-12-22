import { LIST_DEFAULT_LIMIT, LIST_MAX_LIMIT } from "@/shared/server-limits";

/** 終了のタブが、最初に読む件数と、「さらに表示」で足す件数。サーバーの既定の件数と同じにする。 */
export const DONE_PAGE_SIZE = LIST_DEFAULT_LIMIT;

// 終了のタブが一度に読む件数の上限。サーバーが受け付ける上限(`/api/work-items/done` の `limit`)である。
const DONE_LIMIT_MAX = LIST_MAX_LIMIT;

/**
 * URL の `limit` を、終了のタブが読む件数として読む。
 *
 * @param value URL の問い合わせから読んだ値。ルーターが数に直したものか、直せなかった文字列など。
 * @returns 1 から上限までの整数なら、その数。ほかは undefined(最初の件数で読む)。
 */
export function parseDoneLimit(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= DONE_LIMIT_MAX
    ? value
    : undefined;
}

/**
 * URL の `reviewsAndAudits` を、終了のタブがレビューと監査も並べるかとして読む。
 *
 * @param value URL の問い合わせから読んだ値。
 * @returns 真の値なら true。ほかは undefined(並べない)。既定の値を URL に残さないため、false は返さない。
 */
export function parseShowsReviewsAndAudits(value: unknown): true | undefined {
  return value === true ? true : undefined;
}

/**
 * 「さらに表示」で次に読む件数を決める。
 *
 * @param limit 今読んでいる件数。
 * @returns `DONE_PAGE_SIZE` だけ足した件数。上限を超えるときは上限。
 */
export function nextDoneLimit(limit: number): number {
  return Math.min(limit + DONE_PAGE_SIZE, DONE_LIMIT_MAX);
}

/**
 * 終了のタブの、一覧の下に置くもの。
 *
 * - `more`: 「さらに表示」のボタン
 * - `capped`: 一度に読める上限まで読んだので、これ以上は出せないことを伝える文
 * - `none`: 何も置かない(続きがない)
 */
export type DoneListEnd = "more" | "capped" | "none";

/**
 * 終了のタブの、一覧の下に置くものを決める。
 *
 * 上限まで読んだら、続きがあっても「さらに表示」を出さない。サーバーが、それより多くは一度に返さないため。
 * そのときは、続きがあることを隠さず、文で伝える。
 *
 * @param hasMore 読んだ件数の後に、続きの項目があるか。
 * @param limit 今読んでいる件数。
 * @returns 一覧の下に置くもの。
 */
export function doneListEnd(hasMore: boolean, limit: number): DoneListEnd {
  if (!hasMore) return "none";
  return limit < DONE_LIMIT_MAX ? "more" : "capped";
}

/** 上限まで読んだときに、一覧の下に出す文。 */
export const DONE_CAPPED_TEXT = `表示できるのは新しい${DONE_LIMIT_MAX}件までです。`;
