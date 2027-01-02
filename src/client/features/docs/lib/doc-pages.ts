import architecture from "@guide/architecture.md" with { type: "text" };
import assistant from "@guide/assistant.md" with { type: "text" };
import autoRun from "@guide/auto-run.md" with { type: "text" };
import cli from "@guide/cli.md" with { type: "text" };
import data from "@guide/data.md" with { type: "text" };
import devices from "@guide/devices.md" with { type: "text" };
import filter from "@guide/filter.md" with { type: "text" };
import firstWorkItem from "@guide/first-work-item.md" with { type: "text" };
import issues from "@guide/issues.md" with { type: "text" };
import mcp from "@guide/mcp.md" with { type: "text" };
import models from "@guide/models.md" with { type: "text" };
import notifications from "@guide/notifications.md" with { type: "text" };
import overview from "@guide/overview.md" with { type: "text" };
import pullRequests from "@guide/pull-requests.md" with { type: "text" };
import repositories from "@guide/repositories.md" with { type: "text" };
import safety from "@guide/safety.md" with { type: "text" };
import scheduledChecks from "@guide/scheduled-checks.md" with { type: "text" };
import setup from "@guide/setup.md" with { type: "text" };
import stageCustomize from "@guide/stage-customize.md" with { type: "text" };
import stageDesign from "@guide/stage-design.md" with { type: "text" };
import stageImplementation from "@guide/stage-implementation.md" with { type: "text" };
import stageRequirements from "@guide/stage-requirements.md" with { type: "text" };
import stageReview from "@guide/stage-review.md" with { type: "text" };
import stages from "@guide/stages.md" with { type: "text" };
import troubleshooting from "@guide/troubleshooting.md" with { type: "text" };
import upgrading from "@guide/upgrading.md" with { type: "text" };
import workItems from "@guide/work-items.md" with { type: "text" };

import {
  type DocText,
  parseDocText,
} from "@/client/features/docs/lib/doc-text";

/** 画面に出すページ。`slug` は URL の名前で、`docs/guide/` のファイルの名前と同じである。 */
export type DocPage = DocText & {
  readonly slug: string;
  /** ページが入る章の名前。 */
  readonly chapter: string;
};

/** 目次の章。 */
export type DocChapter = {
  readonly title: string;
  readonly pages: readonly DocPage[];
};

// 画面に出すページは、ここに書いたものだけである。並びは、目次の順と、「前へ」「次へ」の順になる。
// `docs/guide/` に置いた文書がすべてここにあることは、tools/doc-check/guide-pages.medium.test.ts が確かめる。
const SOURCES: readonly {
  readonly title: string;
  readonly pages: readonly (readonly [slug: string, markdown: string])[];
}[] = [
  {
    title: "はじめに",
    pages: [
      ["overview", overview],
      ["setup", setup],
      ["repositories", repositories],
      ["first-work-item", firstWorkItem],
    ],
  },
  {
    title: "使い方",
    pages: [
      ["work-items", workItems],
      ["filter", filter],
      ["auto-run", autoRun],
      ["models", models],
      ["pull-requests", pullRequests],
      ["issues", issues],
      ["scheduled-checks", scheduledChecks],
      ["notifications", notifications],
      ["assistant", assistant],
      ["devices", devices],
    ],
  },
  {
    title: "工程",
    pages: [
      ["stages", stages],
      ["stage-requirements", stageRequirements],
      ["stage-design", stageDesign],
      ["stage-implementation", stageImplementation],
      ["stage-review", stageReview],
      ["stage-customize", stageCustomize],
    ],
  },
  {
    title: "連携",
    pages: [
      ["cli", cli],
      ["mcp", mcp],
    ],
  },
  {
    title: "仕組み",
    pages: [
      ["architecture", architecture],
      ["safety", safety],
      ["data", data],
    ],
  },
  {
    title: "運用",
    pages: [
      ["upgrading", upgrading],
      ["troubleshooting", troubleshooting],
    ],
  },
];

/** 目次の並び。 */
export const DOC_CHAPTERS: readonly DocChapter[] = SOURCES.map(
  ({ title, pages }) => ({
    title,
    pages: pages.map(([slug, markdown]) => ({
      slug,
      chapter: title,
      ...parseDocText(markdown),
    })),
  }),
);

const DOC_PAGES: readonly DocPage[] = DOC_CHAPTERS.flatMap(
  (chapter) => chapter.pages,
);

/** `/docs` を開いたときに移る、最初のページ。 */
export const FIRST_DOC_SLUG = "overview";

/**
 * URL の名前からページを探す。
 *
 * @param slug URL の名前。
 * @returns ページ。ないときは undefined。
 */
export function findDocPage(slug: string): DocPage | undefined {
  return DOC_PAGES.find((page) => page.slug === slug);
}

/**
 * ページと見出しを指す文を返す。ほかの画面から、ページへのリンクの名前に使う。
 *
 * @param slug URL の名前。
 * @param anchor 見出しの `#` の後ろの名前。ページ全体を指すときは null。
 * @returns ページの題。見出しがあれば、後ろに添える。ページがないときは undefined。
 */
export function docLinkLabel(
  slug: string,
  anchor: string | null,
): string | undefined {
  const page = findDocPage(slug);
  if (page === undefined) return undefined;
  const heading = page.headings.find(({ id }) => id === anchor);
  return heading === undefined ? page.title : `${page.title} · ${heading.text}`;
}

/**
 * 目次の順で、前と次のページを返す。
 *
 * @param slug 今のページの、URL の名前。
 * @returns 端のページでは、その側が undefined。
 */
export function neighborsOf(slug: string): {
  readonly previous: DocPage | undefined;
  readonly next: DocPage | undefined;
} {
  const index = DOC_PAGES.findIndex((page) => page.slug === slug);
  return {
    previous: index > 0 ? DOC_PAGES[index - 1] : undefined,
    next: index === -1 ? undefined : DOC_PAGES[index + 1],
  };
}
