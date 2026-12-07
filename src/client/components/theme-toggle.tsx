import { MoonIcon, SunIcon } from "lucide-react";
import { m } from "motion/react";
import type { MouseEvent } from "react";

import { SidebarLabel } from "@/client/components/sidebar-label";
import { SidebarTooltip } from "@/client/components/sidebar-tooltip";
import { SwapIcon } from "@/client/components/swap-icon";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/client/components/ui/sidebar";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { useTheme } from "@/client/hooks/use-theme";
import { tapMotion } from "@/client/lib/motion";

export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const reduceMotion = usePrefersReducedMotion();
  // ボタンには、切り替えた先のテーマの名前を出す。
  const label = theme === "dark" ? "ライトモード" : "ダークモード";
  const Icon = theme === "dark" ? SunIcon : MoonIcon;

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    toggle({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  };

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarTooltip content={label}>
          <SidebarMenuButton asChild>
            <m.button
              type="button"
              aria-label={`${label}に切り替える`}
              onClick={handleClick}
              {...tapMotion(reduceMotion)}
            >
              <SwapIcon swapKey={theme} icon={Icon} />
              <SidebarLabel>{label}</SidebarLabel>
            </m.button>
          </SidebarMenuButton>
        </SidebarTooltip>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
