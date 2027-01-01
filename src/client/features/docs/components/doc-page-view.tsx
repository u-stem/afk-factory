import { Link } from "@tanstack/react-router";

import { WrappedText } from "@/client/components/wrapped-text";
import { DocMarkdown } from "@/client/features/docs/components/doc-markdown";
import { DocOutline } from "@/client/features/docs/components/doc-outline";
import {
  type DocPage,
  neighborsOf,
} from "@/client/features/docs/lib/doc-pages";
import { useDocumentTitle } from "@/client/hooks/use-document-title";
import { cn } from "@/client/lib/utils";

// 本文の下の、前か次のページへのリンク。
function NeighborLink({
  page,
  side,
}: {
  page: DocPage;
  side: "previous" | "next";
}) {
  return (
    <Link
      to="/docs/$page"
      params={{ page: page.slug }}
      className={cn(
        "flex min-w-0 flex-col gap-0.5 rounded-lg border border-border px-4 py-3 outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50",
        side === "next" && "text-right sm:col-start-2",
      )}
    >
      <span className="text-xs text-muted-foreground">
        {side === "previous" ? "前へ" : "次へ"}
      </span>
      <span className="text-sm font-medium">
        <WrappedText text={page.title} />
      </span>
    </Link>
  );
}

/**
 * ドキュメントの1ページ。章の名前、題、リード文、本文、前と次のページを並べ、広い幅では右に目次を添える。
 *
 * 列の幅の決まりは、枠(`DocsFrame`)と組で決める。
 */
export function DocPageView({ page }: { page: DocPage }) {
  useDocumentTitle(page.title);
  const { previous, next } = neighborsOf(page.slug);
  return (
    <div className="@5xl:grid @5xl:grid-cols-[minmax(0,1fr)_13rem] @5xl:gap-x-12">
      <article className="max-w-[44rem] min-w-0">
        <p className="text-note font-medium text-primary-text">
          {page.chapter}
        </p>
        <h1
          tabIndex={-1}
          className="mt-1.5 text-[28px] leading-tight font-bold tracking-tight text-pretty focus:outline-none"
        >
          <WrappedText text={page.title} />
        </h1>
        <p className="mt-3 text-[17px]/relaxed text-pretty text-muted-foreground">
          <WrappedText text={page.lead} />
        </p>
        <div className="mt-4 @3xl:hidden">
          <DocOutline headings={page.headings} variant="inline" />
        </div>
        <DocMarkdown source={page.body} />
        {(previous !== undefined || next !== undefined) && (
          <nav
            aria-label="前後のページ"
            className="mt-14 grid gap-3 sm:grid-cols-2"
          >
            {previous !== undefined && (
              <NeighborLink page={previous} side="previous" />
            )}
            {next !== undefined && <NeighborLink page={next} side="next" />}
          </nav>
        )}
      </article>
      <div className="hidden @5xl:block">
        {/* 左の余白は、今読んでいる見出しの印の線を置く場所である(`Outline`)。 */}
        <div className="sticky top-6 -ml-3 max-h-[calc(100svh-3rem)] overflow-y-auto pl-3">
          <DocOutline headings={page.headings} variant="side" />
        </div>
      </div>
    </div>
  );
}
