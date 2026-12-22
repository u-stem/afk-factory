// ⌘K のパレットに、打った文で探した結果を出すときの決まり。画面の決まりは docs/ui/sidebar.md の「コマンドパレット」にある。
import { defaultFilter } from "cmdk";

// 作業項目の値の頭。コマンドの値(表示の文字)と重ならないようにする。
const WORK_ITEM_PREFIX = "work-item:";

// 絞り込みは済んでいるので必ず残すための点。合うコマンドより下に並ぶよう、ごく小さくする。
const WORK_ITEM_SCORE = 1e-12;

/**
 * パレットの項目の値を、作業項目の ID から作る。
 *
 * @param id 作業項目の ID。
 */
export function workItemValue(id: string): string {
  return `${WORK_ITEM_PREFIX}${id}`;
}

/**
 * パレットの項目の値が、作業項目のものか。
 *
 * @param value 項目の値。
 */
export function isWorkItemValue(value: string): boolean {
  return value.startsWith(WORK_ITEM_PREFIX);
}

/**
 * cmdk の `filter`。作業項目は必ず残し、コマンドは cmdk の当て方に任せる。
 *
 * 作業項目は、サーバーと画面で絞り済みである。題の語が、cmdk の曖昧な一致で落ちないようにする。
 *
 * @param value 項目の値。
 * @param search 打った文。
 * @param keywords 項目の、絞り込みに使う語。
 * @returns 点。0 は出さないことを表し、大きいほど上に並ぶ。
 */
export function paletteFilter(
  value: string,
  search: string,
  keywords?: string[],
): number {
  return isWorkItemValue(value)
    ? WORK_ITEM_SCORE
    : defaultFilter(value, search, keywords);
}

/**
 * 打った文への、検索の答え。
 *
 * `match` は、今の文を受け取って、当たる項目を返す関数。検索に失敗したら null。
 */
export type PaletteAnswer<T> = {
  readonly query: string;
  readonly match: ((current: string) => readonly T[]) | null;
};

/**
 * 今の文と、最後に届いた答えから、出すものを決める。
 *
 * 次の答えを待つ間は、前の答えを今の文で絞って出し続ける。行が消えて出直すちらつきと、当たらない行を Enter で開くことを防ぐため。
 *
 * @param query 今の文。前後の空白を除いたもの。
 * @param answer 最後に届いた答え。まだなければ undefined。
 * @returns `items` は出す項目。`pending` は、今の文の答えを待っているか(「見つかりません」を出さない)。
 *   `failed` は、最後の検索が失敗したか。
 */
export function paletteSearchView<T>(
  query: string,
  answer: PaletteAnswer<T> | undefined,
): {
  readonly items: readonly T[];
  readonly pending: boolean;
  readonly failed: boolean;
} {
  if (query === "") return { items: [], pending: false, failed: false };
  return {
    items: answer?.match?.(query) ?? [],
    pending: answer?.query !== query,
    failed: answer?.match === null,
  };
}
