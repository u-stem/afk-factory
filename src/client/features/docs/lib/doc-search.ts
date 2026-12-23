// ⌘K のドキュメントの検索の、当て方と並べ方。決まりは docs/ui/sidebar.md の「コマンドパレット」にある。
import type { DocPage } from "@/client/features/docs/lib/doc-pages";
import type { DocHeading } from "@/client/features/docs/lib/doc-text";

/** 検索の結果として出す件数の上限。下に並ぶ作業項目を、画面の外へ押し出さない数にする。 */
export const DOC_SEARCH_LIMIT = 5;

/** 当たったページか、ページの中の見出し。 */
export type DocHit = {
  readonly slug: string;
  /** ページの題。 */
  readonly page: string;
  /** 当たった見出し。ページの題に当たったときは undefined。 */
  readonly heading: DocHeading | undefined;
};

/**
 * 打った文に当たるページと見出しを、出す順に並べる。
 *
 * 空白(全角を含む)で区切った語を、すべて含むものを出す。大文字と小文字は区別しない。
 * 見出しは、ページの題と合わせて当てる。ただし、語が1つも見出しに当たらなければ出さない。ページに当たっただけで、見出しがすべて並ぶのを防ぐため。
 *
 * @param pages 探すページ。目次の順。
 * @param query 打った文。空か空白だけなら、何も返さない。
 * @returns ページ、見出しの順。どちらも目次の順で、合わせて `DOC_SEARCH_LIMIT` 件まで。
 */
export function searchDocPages(
  pages: readonly DocPage[],
  query: string,
): readonly DocHit[] {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  if (words.length === 0) return [];

  const byTitle = pages
    .filter((page) => {
      const title = page.title.toLowerCase();
      return words.every((word) => title.includes(word));
    })
    .map((page) => ({
      slug: page.slug,
      page: page.title,
      heading: undefined,
    }));
  const byHeading = pages.flatMap((page) => {
    const title = page.title.toLowerCase();
    return page.headings
      .filter((heading) => {
        const text = heading.text.toLowerCase();
        return (
          words.some((word) => text.includes(word)) &&
          words.every((word) => text.includes(word) || title.includes(word))
        );
      })
      .map((heading) => ({ slug: page.slug, page: page.title, heading }));
  });
  return [...byTitle, ...byHeading].slice(0, DOC_SEARCH_LIMIT);
}
