import { ArrowUpRightIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/client/lib/utils";

/**
 * 新しいタブで開く、外のページへのリンク。一覧の行や、詳細の属性に置く。
 *
 * 押せるのは中身(文字と矢印)の幅だけにし、行の空いたところへは広げない。
 * 長い中身は、行の幅に収まるよう縮んで切れる。
 * 文字の大きさは、置く場所から受け継ぐ。詳細の属性で、ほかの値と大きさを揃えるため。
 *
 * 右上への矢印と、読み上げだけの「(新しいタブで開く)」を添える。
 * `quietArrow` では、矢印を、ポインターを乗せたときと、キーボードで選んだときだけ見せる。場所は空けておくので、文字は動かない。
 * 行き先がラベルで分かり、矢印のないリンクと縦に並ぶ所(詳細の右の欄)で使う。
 * 下から出る面(`BottomSheet`)の中では、いつも見せる。指では乗せられず、右端に空きだけが残るため。
 * `data-*` などの属性は、そのまま `a` に渡す。
 */
export function ExternalLink({
  href,
  quietArrow = false,
  children,
  ...rest
}: { href: string; quietArrow?: boolean; children: ReactNode } & Omit<
  ComponentProps<"a">,
  "href" | "target" | "rel" | "className" | "children"
>) {
  return (
    <a
      {...rest}
      href={href}
      target="_blank"
      rel="noreferrer"
      className="group/external inline-flex min-w-0 items-center gap-1.5 rounded-sm outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {children}
      <ArrowUpRightIcon
        aria-hidden="true"
        className={cn(
          "size-3 shrink-0 text-muted-foreground",
          quietArrow &&
            "opacity-0 transition-opacity group-hover/external:opacity-100 group-focus-visible/external:opacity-100 in-data-sheet:opacity-100",
        )}
      />
      <span className="sr-only">(新しいタブで開く)</span>
    </a>
  );
}
