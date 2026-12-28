import { Link, useNavigate } from "@tanstack/react-router";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { BottomSheet } from "@/client/components/bottom-sheet";
import { SHEET_ROW, SheetRows } from "@/client/components/sheet-rows";
import { Button } from "@/client/components/ui/button";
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
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { focusMainHeading } from "@/client/lib/main-content";
import { ROW_PRESENCE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 追って見せる行の、上下に空ける余白(px)。端に貼り付かず、前後の行も少し見えるようにする。
const FOLLOW_MARGIN_PX = 24;

// 下から出る面で、開いているページの行の上下に空ける余白(px)。前後の2行ほどと、章の名前が見える。
const SHEET_MARGIN_PX = 120;

const NAV_LABEL = "ドキュメントのページ";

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
    <nav ref={nav} aria-label={NAV_LABEL} className={className}>
      {DOC_CHAPTERS.map((chapter, index) => (
        <div key={chapter.title} className="not-first:mt-6">
          {/* 見出しの要素にはしない。ページの題(h1)より前に、段の低い見出しが並ぶのを避けるため。 */}
          <p
            id={`${id}-${index}`}
            className="px-2.5 pb-1.5 text-note font-medium text-muted-foreground"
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

// スマホの幅の、ページの一覧。ページが多いので、選択欄ではなく、下から出る面に、章ごとに並べる。
function DocNavSheet({ current }: { current: string | undefined }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  // 面のリンクでページを移ったか。閉じ終えたときの、フォーカスの移し先を決めるのに使う。
  const moved = useRef(false);
  const title = DOC_CHAPTERS.flatMap(({ pages }) => pages).find(
    ({ slug }) => slug === current,
  )?.title;
  return (
    <>
      <Button
        ref={opener}
        type="button"
        variant="outline"
        aria-label={`${NAV_LABEL} ${title ?? ""}`.trimEnd()}
        aria-haspopup="dialog"
        onClick={() => {
          moved.current = false;
          setOpen(true);
        }}
        className="h-11 w-full justify-between rounded-xl px-4 text-base font-normal"
      >
        <span className="truncate">{title ?? NAV_LABEL}</span>
        <ChevronDownIcon className="text-muted-foreground" />
      </Button>
      <BottomSheet
        open={open}
        onOpenChange={setOpen}
        title={NAV_LABEL}
        onClosed={() => {
          // ページを移っても、開いたボタンは残る。移ったときは、読み始める所へ移す。
          if (moved.current) focusMainHeading();
          else opener.current?.focus();
        }}
      >
        <DocNavRows
          current={current}
          onMove={(slug) => {
            moved.current = slug !== current;
            setOpen(false);
          }}
        />
      </BottomSheet>
    </>
  );
}

function DocNavRows({
  current,
  onMove,
}: {
  current: string | undefined;
  onMove: (slug: string) => void;
}) {
  const currentRow = useRef<HTMLAnchorElement>(null);
  // 開いているページの行から見せる。面は、ページの全部が収まるほど高くないため。
  useLayoutEffect(() => {
    const row = currentRow.current;
    const body = row?.closest("[data-sheet-body]");
    if (row === null || body === null || body === undefined) return;
    const { top, height } = row.getBoundingClientRect();
    body.scrollTop = scrollTopToShow(
      { scrollTop: body.scrollTop, height: body.clientHeight },
      { top: top - body.getBoundingClientRect().top + body.scrollTop, height },
      SHEET_MARGIN_PX,
    );
  }, []);
  return DOC_CHAPTERS.map((chapter) => (
    <SheetRows key={chapter.title} label={chapter.title}>
      {chapter.pages.map(({ slug, title }) => {
        const selected = slug === current;
        return (
          <Link
            key={slug}
            ref={selected ? currentRow : undefined}
            to="/docs/$page"
            params={{ page: slug }}
            aria-current={selected ? "page" : undefined}
            onClick={() => onMove(slug)}
            className={cn(SHEET_ROW, "justify-between")}
          >
            <span className="min-w-0">{title}</span>
            {selected && (
              <CheckIcon
                aria-hidden="true"
                className="size-5 shrink-0 text-primary-text"
              />
            )}
          </Link>
        );
      })}
    </SheetRows>
  ));
}

/**
 * 左の列が出ない幅の、ページの一覧。本文の上に置く。
 *
 * スマホの幅では、下から出る面を開くボタンにする。それより広い幅では、選択欄にする。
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
  const onPhone = usePhoneWidth();
  const navigate = useNavigate();
  return (
    <div className={className}>
      {onPhone ? (
        <DocNavSheet current={current} />
      ) : (
        <Select
          value={current ?? ""}
          onValueChange={(page) => {
            void navigate({ to: "/docs/$page", params: { page } });
          }}
        >
          <SelectTrigger aria-label={NAV_LABEL} className="w-full">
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
      )}
    </div>
  );
}
