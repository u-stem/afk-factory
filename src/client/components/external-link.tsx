import { ArrowUpRightIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

/**
 * 新しいタブで開く、外のページへのリンク。一覧の行や、詳細の属性に置く。
 *
 * 押せるのは中身(文字と矢印)の幅だけにし、行の空いたところへは広げない。
 * 長い中身は、行の幅に収まるよう縮んで切れる。
 * 文字の大きさは、置く場所から受け継ぐ。詳細の属性で、ほかの値と大きさを揃えるため。
 *
 * 右上への矢印と、読み上げだけの「(新しいタブで開く)」を添える。
 * `data-*` などの属性は、そのまま `a` に渡す。
 */
export function ExternalLink({
  href,
  children,
  ...rest
}: { href: string; children: ReactNode } & Omit<
  ComponentProps<"a">,
  "href" | "target" | "rel" | "className" | "children"
>) {
  return (
    <a
      {...rest}
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex min-w-0 items-center gap-1.5 rounded-sm outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {children}
      <ArrowUpRightIcon
        aria-hidden="true"
        className="size-3 shrink-0 text-muted-foreground"
      />
      <span className="sr-only">(新しいタブで開く)</span>
    </a>
  );
}
