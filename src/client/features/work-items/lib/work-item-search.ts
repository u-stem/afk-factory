// ⌘K の作業項目の検索の、当て方と並べ方。決まりは docs/ui/sidebar.md の「コマンドパレット」にある。
import { SEARCH_MAX_LENGTH } from "@/shared/server-limits";
import { workItemDigits } from "@/shared/work-item-ref";

/** 検索の結果として出す件数の上限。 */
export const SEARCH_RESULT_LIMIT = 8;

/** 当てるのに使う、項目の性質。 */
type Searchable = {
  readonly id: string;
  readonly number: number;
  readonly title: string;
};

// 語の読み方は、サーバー(`server/domain/work-item-search.ts`)と揃える。
function termsOf(query: string) {
  return query
    .split(/\s+/)
    .filter((word) => word !== "")
    .map((text) => ({
      text: foldAscii(text),
      digits: workItemDigits(text.normalize("NFKC")) ?? null,
    }));
}

// 大文字と小文字を区別しないのは、半角の英字だけにする。サーバーの SQLite の `lower` と揃えるため。
function foldAscii(text: string): string {
  return text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

/**
 * 項目が、打った文に当たるか。すべての語が、題の部分か、番号の前方に当たること。
 *
 * @param item 項目の番号と題。
 * @param query 打った文。空か空白だけなら、どの項目にも当たる。
 */
export function matchesSearch(item: Searchable, query: string): boolean {
  const title = foldAscii(item.title);
  const number = String(item.number);
  return termsOf(query).every(
    ({ text, digits }) =>
      title.includes(text) || (digits !== null && number.startsWith(digits)),
  );
}

/**
 * 打った文に当たる項目を選んで、出す順に並べる。
 *
 * 番号がちょうど合う項目、終わっていない項目(渡した順)、終わった項目(渡した順)の順にする。
 *
 * @param query 打った文。空か空白だけなら、何も返さない。
 * @param lists.unfinished 終わっていない項目。一覧の順。
 * @param lists.finished 終わった項目。終わった新しい順。
 * @returns 当たった項目。`SEARCH_RESULT_LIMIT` 件まで。
 */
export function rankSearchResults<T extends Searchable>(
  query: string,
  lists: { readonly unfinished: readonly T[]; readonly finished: readonly T[] },
): readonly T[] {
  const terms = termsOf(query);
  if (terms.length === 0) return [];
  // 2つの読みの間に終わった項目は、両方にある。新しいほうの、終わった側を残す。
  const finishedIds = new Set(lists.finished.map((item) => item.id));
  const found = [
    ...lists.unfinished.filter((item) => !finishedIds.has(item.id)),
    ...lists.finished,
  ].filter((item) => matchesSearch(item, query));
  const exact = new Set(terms.map((term) => term.digits));
  const isExact = (item: T) => exact.has(String(item.number));
  return [
    ...found.filter(isExact),
    ...found.filter((item) => !isExact(item)),
  ].slice(0, SEARCH_RESULT_LIMIT);
}

/**
 * ⌘K の作業項目の検索を作る。
 *
 * 終わっていない項目は一覧を丸ごと読んで画面で絞り、終わった項目はサーバーに絞らせる。
 *
 * @param reads.unfinished 終わっていない項目を、一覧の順に読む関数。
 * @param reads.finished 打った文に当たる終わった項目を、`limit` 件まで読む関数。
 * @returns 打った文と中断の合図を受け取って読み、今の文を受け取って当たる項目を返す関数を返す。
 *   返す関数は、次の答えを待つ間に、前の答えを今の文で絞るのに使う。
 */
export function createWorkItemSearch<T extends Searchable>(reads: {
  readonly unfinished: (signal: AbortSignal) => Promise<readonly T[]>;
  readonly finished: (
    query: { readonly limit: number; readonly search: string },
    signal: AbortSignal,
  ) => Promise<readonly T[]>;
}): (
  query: string,
  signal: AbortSignal,
) => Promise<(current: string) => readonly T[]> {
  return async (query, signal) => {
    const [unfinished, finished] = await Promise.all([
      reads.unfinished(signal),
      reads.finished(
        {
          limit: SEARCH_RESULT_LIMIT,
          search: query.slice(0, SEARCH_MAX_LENGTH),
        },
        signal,
      ),
    ]);
    return (current) => rankSearchResults(current, { unfinished, finished });
  };
}
