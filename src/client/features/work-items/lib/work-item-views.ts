/** 作業項目の一覧の表示。`unfinished` は未完了の項目を区切って並べ、`done` は終わった項目を1本に並べる。 */
export type WorkItemView = "unfinished" | "done";

/**
 * 未完了の表示に並ぶ項目の数を数える。表示の切り替えに添える。
 *
 * @param items 未完了の一覧。全体の項目を、絞らずに渡す。
 * @param productId 絞るプロダクトの ID(効いているプロダクトで比べる)。undefined なら絞らない。
 * @returns 項目の数。
 */
export function unfinishedCountOf(
  items: readonly { readonly productId: string | null }[],
  productId: string | undefined,
): number {
  return productId === undefined
    ? items.length
    : items.filter((item) => item.productId === productId).length;
}

/**
 * 未完了の表示が空のときの文を決める。
 *
 * 終わった項目があれば、項目がないのではなく、未完了の項目がないことを伝える。
 *
 * @param inProduct プロダクトのページの作業項目のタブか。
 * @param doneCount 同じ範囲(全体か、そのプロダクト)の、終わった項目の数。
 * @returns 空の表示の文。
 */
export function unfinishedEmptyText(
  inProduct: boolean,
  doneCount: number,
): string {
  const scope = inProduct ? "このプロダクトの" : "";
  return doneCount === 0
    ? `${scope}作業項目はまだありません。`
    : `${scope}未完了の作業項目はありません。`;
}

/**
 * 完了の表示が空のときの文を決める。
 *
 * @param inProduct プロダクトのページの作業項目のタブか。
 * @returns 空の表示の文。
 */
export function doneEmptyText(inProduct: boolean): string {
  return inProduct
    ? "このプロダクトの完了した作業項目はまだありません。"
    : "完了した作業項目はまだありません。";
}

/** 完了の表示が、最初に読む件数と、「さらに表示」で足す件数。 */
export const DONE_PAGE_SIZE = 50;

// 完了の表示が一度に読む件数の上限。サーバーが受け付ける上限(`/api/work-items/done` の `limit`)と同じ値にする。
const DONE_LIMIT_MAX = 1000;

/**
 * URL の `limit` を、完了の表示が読む件数として読む。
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
 * 「さらに表示」で次に読む件数を決める。
 *
 * @param limit 今読んでいる件数。
 * @returns `DONE_PAGE_SIZE` だけ足した件数。上限を超えるときは上限。
 */
export function nextDoneLimit(limit: number): number {
  return Math.min(limit + DONE_PAGE_SIZE, DONE_LIMIT_MAX);
}

/**
 * 完了の表示の、一覧の下に置くもの。
 *
 * - `more`: 「さらに表示」のボタン
 * - `capped`: 一度に読める上限まで読んだので、これ以上は出せないことを伝える文
 * - `none`: 何も置かない(続きがない)
 */
export type DoneListEnd = "more" | "capped" | "none";

/**
 * 完了の表示の、一覧の下に置くものを決める。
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
export const DONE_CAPPED_TEXT = `表示できるのは新しい ${DONE_LIMIT_MAX} 件までです。`;
