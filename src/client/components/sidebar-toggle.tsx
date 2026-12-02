import { Shortcut } from "@/client/components/shortcut";
import {
  QUIET_TOOLTIP,
  QUIET_TOOLTIP_CONTENT,
} from "@/client/components/sidebar-tooltip";
import { SidebarTrigger, useSidebar } from "@/client/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { preventTooltipUnlessTab } from "@/client/lib/tab-focus-watch";
import { cn } from "@/client/lib/utils";

/** 開閉の状態を `aria-expanded` で伝える、サイドバーの開閉ボタン。 */
export function SidebarToggle() {
  const { isMobile, open, openMobile } = useSidebar();

  return (
    <Tooltip {...QUIET_TOOLTIP}>
      <TooltipTrigger asChild onFocus={preventTooltipUnlessTab}>
        <SidebarTrigger
          aria-label="サイドバーを開閉"
          aria-expanded={isMobile ? openMobile : open}
          className="text-muted-foreground hover:text-foreground"
        />
      </TooltipTrigger>
      {/* ⌘B の動作そのものは、shadcn/ui のサイドバーが持っている。ここでは知らせるだけ。 */}
      <TooltipContent
        side="bottom"
        className={cn("flex items-center gap-2", QUIET_TOOLTIP_CONTENT)}
      >
        サイドバーを開閉
        <Shortcut letter="b" />
      </TooltipContent>
    </Tooltip>
  );
}
