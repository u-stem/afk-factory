import { Link, useNavigate } from "@tanstack/react-router";
import { LayoutGroup, m } from "motion/react";
import { useId } from "react";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { DOC_CHAPTERS } from "@/client/features/docs/lib/doc-pages";
import { SELECTION_SLIDE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * ページの一覧。章ごとに分けて、左の列に置く。
 *
 * 選んだページの地は、選んだページへ滑って移る。ページを移っても作り直されないよう、枠に置く。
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
  return (
    <LayoutGroup id={id}>
      <nav aria-label="ドキュメントのページ" className={className}>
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
                        "relative isolate flex rounded-md px-2.5 py-1.5 text-sm/5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        selected
                          ? "font-medium text-foreground"
                          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                      )}
                    >
                      {selected && (
                        <m.span
                          layoutId="doc-nav-selection"
                          aria-hidden="true"
                          transition={SELECTION_SLIDE}
                          // 角の丸みは style に書く。className の値は、地の伸び縮みで歪む。
                          style={{ borderRadius: 8 }}
                          className="absolute inset-0 -z-10 bg-accent"
                        />
                      )}
                      {page.title}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </LayoutGroup>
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
