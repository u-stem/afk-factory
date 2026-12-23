import { Link, useNavigate } from "@tanstack/react-router";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useEffectEvent, useId, useRef } from "react";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { DocOutline } from "@/client/features/docs/components/doc-outline";
import { DOC_CHAPTERS } from "@/client/features/docs/lib/doc-pages";
import { scrollTopToShow } from "@/client/features/docs/lib/nav-scroll";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { ROW_PRESENCE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 追って見せる行の、上下に空ける余白(px)。端に貼り付かず、前後の行も少し見えるようにする。
const FOLLOW_MARGIN_PX = 24;

/**
 * ページの一覧。章ごとに分けて、左の列に置く。
 *
 * 右の目次の列が出ない幅では、開いているページの下に、そのページの見出しを並べる。目次を、いつも見える所に置くため。
 * 見出しの並びは、高さごと出入りする。ページを移っても作り直されないよう、枠に置く。
 * 一覧が窓より長いときは、開いているページと、今読んでいる見出しが見えるように、一覧の中だけをスクロールする。
 * 選んだページの地は滑らせない。上の目次が同時に縮むと、滑る地が引かれて、行き先と逆へ動くため。
 *
 * @param current 開いているページの、URL の名前。
 */
export function DocNav({
  current,
  className,
}: {
  current: string | undefined;
  className?: string;
}) {
  const id = useId();
  const nav = useRef<HTMLElement>(null);
  const reduceMotion = usePrefersReducedMotion();

  // 見せる範囲は、開いているページの行と目次の全体。列に収まらないほど長ければ、今読んでいる見出しだけにする。
  const follow = (behavior: "smooth" | "instant") => {
    const view = nav.current;
    const link = view?.querySelector('a[aria-current="page"]');
    const page = link?.closest("li");
    if (view === null || page === null || page === undefined) return;
    const fits =
      page.getBoundingClientRect().height + FOLLOW_MARGIN_PX * 2 <=
      view.clientHeight;
    const shown = fits
      ? page
      : (page.querySelector('[aria-current="location"]') ?? page);
    const { top, height } = shown.getBoundingClientRect();
    view.scrollTo({
      top: scrollTopToShow(
        { scrollTop: view.scrollTop, height: view.clientHeight },
        {
          top: top - view.getBoundingClientRect().top + view.scrollTop,
          height,
        },
        FOLLOW_MARGIN_PX,
      ),
      behavior,
    });
  };
  const followSmoothly = () => follow(reduceMotion ? "instant" : "smooth");
  const showOnOpen = useEffectEvent(() => follow("instant"));
  useEffect(() => showOnOpen(), []);

  return (
    <nav ref={nav} aria-label="ドキュメントのページ" className={className}>
      {DOC_CHAPTERS.map((chapter, index) => (
        <div key={chapter.title} className="not-first:mt-6">
          {/* 見出しの要素にはしない。ページの題(h1)より前に、段の低い見出しが並ぶのを避けるため。 */}
          <p
            id={`${id}-${index}`}
            className="px-2.5 pb-1.5 text-[13px] font-medium text-muted-foreground"
          >
            {chapter.title}
          </p>
          <ul
            aria-labelledby={`${id}-${index}`}
            className="flex flex-col gap-0.5"
          >
            {chapter.pages.map((page) => {
              const selected = page.slug === current;
              return (
                <li key={page.slug}>
                  <Link
                    to="/docs/$page"
                    params={{ page: page.slug }}
                    aria-current={selected ? "page" : undefined}
                    className={cn(
                      "flex rounded-md px-2.5 py-1.5 text-sm/5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      selected
                        ? "bg-accent font-medium text-foreground"
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                    )}
                  >
                    {page.title}
                  </Link>
                  <AnimatePresence initial={false}>
                    {selected && (
                      <m.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={ROW_PRESENCE}
                        // 高さが決まってから、開いたページを見せる。
                        onAnimationComplete={followSmoothly}
                        // flow-root は、中の上下の余白を箱に収める。外へ抜けると、出入りの最後に、下の行が余白のぶん跳ねる。
                        className="flow-root overflow-clip [overflow-clip-margin:4px] @5xl:hidden"
                      >
                        {/* 左の線は、今読んでいる見出しの印(`OutlineList` の `-left-3`)と、同じ位置に引く。 */}
                        <div
                          role="group"
                          aria-label="目次"
                          className="my-1 ml-2.5 border-l border-border py-0.5 pl-[11px]"
                        >
                          <DocOutline
                            headings={page.headings}
                            variant="nested"
                            onCurrentChange={followSmoothly}
                          />
                        </div>
                      </m.div>
                    )}
                  </AnimatePresence>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/**
 * 狭い幅の、ページの一覧。左の列の代わりに、本文の上に置く選択欄。
 *
 * @param current 開いているページの、URL の名前。
 */
export function DocNavSelect({
  current,
  className,
}: {
  current: string | undefined;
  className?: string;
}) {
  const navigate = useNavigate();
  return (
    <div className={className}>
      <Select
        value={current ?? ""}
        onValueChange={(page) => {
          void navigate({ to: "/docs/$page", params: { page } });
        }}
      >
        <SelectTrigger aria-label="ドキュメントのページ" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {DOC_CHAPTERS.map((chapter) => (
            <SelectGroup key={chapter.title}>
              <SelectLabel>{chapter.title}</SelectLabel>
              {chapter.pages.map((page) => (
                <SelectItem key={page.slug} value={page.slug}>
                  {page.title}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
