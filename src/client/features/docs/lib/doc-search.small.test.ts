import { describe, expect, test } from "bun:test";

import {
  DOC_SEARCH_LIMIT,
  searchDocPages,
} from "@/client/features/docs/lib/doc-search";
import { parseDocText } from "@/client/features/docs/lib/doc-text";

function page(slug: string, markdown: string) {
  return { slug, chapter: "章", ...parseDocText(markdown) };
}

const PAGES = [
  page("cli", "# CLI を使う\n\n端末から使います。\n\n## 入れる\n\n## 足す\n"),
  page(
    "notifications",
    "# 通知\n\n知らせます。\n\n## 通知を入れる\n\n### Mac の設定\n",
  ),
];

function hits(query: string) {
  return searchDocPages(PAGES, query).map(({ slug, heading }) => [
    slug,
    heading?.text,
  ]);
}

describe("searchDocPages", () => {
  test("finds nothing before anything is typed", () => {
    expect(hits(" 　")).toEqual([]);
  });

  test("lists pages before headings", () => {
    expect(hits("通知")).toEqual([
      ["notifications", undefined],
      ["notifications", "通知を入れる"],
    ]);
  });

  test("finds a heading of any level without regard to case", () => {
    expect(hits("mac")).toEqual([["notifications", "Mac の設定"]]);
  });

  test("finds a heading by words of the page and of the heading", () => {
    expect(hits("cli　入れる")).toEqual([["cli", "入れる"]]);
  });

  test("leaves the headings out when only the page matches", () => {
    expect(hits("CLI")).toEqual([["cli", undefined]]);
  });

  test("needs every word", () => {
    expect(hits("通知 ない")).toEqual([]);
  });

  test("keeps the results few", () => {
    const many = Array.from({ length: DOC_SEARCH_LIMIT + 1 }, (_, index) =>
      page(`p${index}`, "# 通知\n\n知らせます。\n"),
    );

    expect(searchDocPages(many, "通知")).toHaveLength(DOC_SEARCH_LIMIT);
  });
});
