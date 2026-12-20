import { CoffeeIcon } from "lucide-react";
import { m } from "motion/react";

import { SidebarLabel } from "@/client/components/sidebar-label";
import { SidebarTooltip } from "@/client/components/sidebar-tooltip";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/client/components/ui/sidebar";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { tapMotion } from "@/client/lib/motion";

/**
 * サイドバーのフッターの先頭に置く「離席する」の行。「自動進行」の行の上に並べる。
 *
 * 離席中の表示は持たない。離席中は、画面全体を `AwayOverlay` が覆うため。
 *
 * @param onStart 離席を始める関数。
 */
export function AwayRow({ onStart }: { onStart: () => void }) {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarTooltip content={<span aria-hidden="true">離席する</span>}>
          <SidebarMenuButton asChild>
            <m.button
              type="button"
              onClick={onStart}
              {...tapMotion(reduceMotion)}
            >
              <CoffeeIcon />
              <SidebarLabel>離席する</SidebarLabel>
            </m.button>
          </SidebarMenuButton>
        </SidebarTooltip>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
