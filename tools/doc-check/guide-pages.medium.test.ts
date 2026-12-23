import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";

import { DOC_CHAPTERS } from "@/client/features/docs/lib/doc-pages";
import { rehypeDocTree } from "@/client/features/docs/lib/doc-tree";

import { headingAnchors, linkReferences } from "./references";

// 画面の `/docs` に出すガイドのページを確かめる。決まりは docs/ui/docs.md の「本文の書き方」にある。

const GUIDE = join(import.meta.dir, "..", "..", "docs", "guide");

// 1ページの長さの上限(行)。細かい決まりが増えて、使い方が埋もれるのを防ぐ。
const MAX_LINES = 150;

const pages = DOC_CHAPTERS.flatMap((chapter) => chapter.pages);
const slugs = new Set(pages.map((page) => page.slug));

const sources = new Map(
  await Promise.all(
    pages.map(
      async ({ slug }) =>
        [slug, await Bun.file(join(GUIDE, `${slug}.md`)).text()] as const,
    ),
  ),
);

function sourceOf(slug: string): string {
  return sources.get(slug) ?? "";
}

// リンクの先が、画面に出るページと、そこにある見出しか。
function opensInDocs(
  slug: string,
  link: { readonly target: string; readonly anchor: string | undefined },
): boolean {
  const page =
    link.target === "" ? slug : /^\.\/([\w-]+)\.md$/.exec(link.target)?.[1];
  if (page === undefined || !slugs.has(page)) return false;
  return (
    link.anchor === undefined ||
    headingAnchors(sourceOf(page)).includes(decodeURIComponent(link.anchor))
  );
}

// 書いたのに画面に出し忘れたページを見つける。長い文書は docs/reference/ に置く。
test("the screen shows every page of docs/guide", () => {
  const files = Array.from(new Bun.Glob("*.md").scanSync({ cwd: GUIDE }));

  expect(files.toSorted()).toEqual(
    [...slugs].map((slug) => `${slug}.md`).toSorted(),
  );
});

describe.each(pages.map((page) => [page.slug, page] as const))(
  "the guide page %s",
  (slug, page) => {
    test(`has at most ${MAX_LINES} lines`, () => {
      expect(sourceOf(slug).trimEnd().split("\n").length).toBeLessThanOrEqual(
        MAX_LINES,
      );
    });

    // リード文は、Markdown として描かないので、印を書くと、そのまま文字で出る。
    test("has a lead without markup", () => {
      expect(page.lead).not.toMatch(/[`*[\]]/);
    });

    // 画面の見出しの名前を GitHub と揃え、同じ見出しを2つ書かない(2つ目には、GitHub が番号を付ける)。
    test("has the same heading anchors on the screen as on GitHub", () => {
      expect(page.headings.map((heading) => heading.id)).toEqual(
        headingAnchors(page.body),
      );
    });

    // 目次は Markdown から、画面の見出しは描いた後の文字から、名前を作る。2つが食い違うと、目次を押しても移らない。
    test("draws headings with the ids that the outline uses", () => {
      const html = renderToStaticMarkup(
        createElement(Markdown, { rehypePlugins: [rehypeDocTree] }, page.body),
      );
      const drawn = Array.from(html.matchAll(/<h[23] id="([^"]+)"/g)).map(
        (match) => match[1],
      );

      expect(drawn).toEqual(page.headings.map((heading) => heading.id));
    });

    test("links only to pages and headings that the screen shows", () => {
      const dead = linkReferences(sourceOf(slug)).filter(
        (link) => !opensInDocs(slug, link),
      );

      expect(dead).toEqual([]);
    });
  },
);
