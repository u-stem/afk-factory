// 同じフォルダのページへのリンク。GitHub でも開けるよう、文書には、ファイルの名前で書く。
const PAGE_LINK = /^\.\/([\w-]+)\.md(#.+)?$/;

/**
 * ガイドの Markdown のリンクの行き先を、画面の行き先に替える。react-markdown の `urlTransform` に渡す。
 *
 * @param href 文書に書かれた行き先。
 * @returns ページへのリンクは `/docs/<ページ>`。ページの中の見出しと `https:` の URL は、そのまま。
 *   ほかの行き先は undefined で、リンクにしない。書かないことは、文書のテストが守る。
 */
export function toDocHref(href: string): string | undefined {
  if (href.startsWith("#") || href.startsWith("https://")) return href;
  const page = PAGE_LINK.exec(href);
  return page === null ? undefined : `/docs/${page[1]}${page[2] ?? ""}`;
}
