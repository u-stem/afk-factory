import { cn } from "@/client/lib/utils";

/** 本文の左に置く、ページの一覧の見出しの見た目。 */
export const SIDE_NAV_LABEL =
  "px-2.5 pb-1.5 text-note font-medium text-muted-foreground";

/**
 * 本文の左に置く、ページの一覧のリンクの見た目。
 *
 * 選んだページの地は滑らせず、押した行にすぐ付ける。サイドバーの選択と揃えるためである。
 *
 * @param selected 開いているページか。
 */
export function sideNavLink(selected: boolean): string {
  return cn(
    "flex rounded-md px-2.5 py-1.5 text-sm/5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
    selected
      ? "bg-accent font-medium text-foreground"
      : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
  );
}
