import { Shortcut } from "@/client/components/shortcut";
import { QUIET_TOOLTIP } from "@/client/components/sidebar-tooltip";
import { SidebarTrigger, useSidebar } from "@/client/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";

/** 開閉の状態を `aria-expanded` で伝える、サイドバーの開閉ボタン。 */
export function SidebarToggle() {
  const { isMobile, open, openMobile } = useSidebar();

  return (
    <Tooltip {...QUIET_TOOLTIP}>
      <TooltipTrigger asChild>
        <SidebarTrigger
          aria-label="サイドバーを開閉"
          aria-expanded={isMobile ? openMobile : open}
          className="text-muted-foreground hover:text-foreground"
        />
      </TooltipTrigger>
      {/* ⌘B の動作そのものは、shadcn/ui のサイドバーが持っている。ここでは知らせるだけ。 */}
      <TooltipContent side="bottom" className="flex items-center gap-2">
        サイドバーを開閉
        <Shortcut letter="b" />
      </TooltipContent>
    </Tooltip>
  );
}
