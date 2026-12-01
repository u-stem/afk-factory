import { MoonIcon, SunIcon } from "lucide-react";
import { AnimatePresence, m, type Transition } from "motion/react";
import type { MouseEvent } from "react";
import { SidebarLabel } from "@/client/components/sidebar-label";
import { SidebarTooltip } from "@/client/components/sidebar-tooltip";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/client/components/ui/sidebar";
import { useTheme } from "@/client/hooks/use-theme";
import { TAP } from "@/client/lib/motion";

const ICON_SPRING: Transition = {
  type: "spring",
  stiffness: 320,
  damping: 22,
};

export function ThemeToggle() {
  const { theme, toggle } = useTheme();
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
              whileTap={TAP}
            >
              <span className="relative grid size-4 shrink-0 place-items-center">
                <AnimatePresence initial={false}>
                  <m.span
                    key={theme}
                    className="absolute inset-0 grid place-items-center"
                    initial={{ opacity: 0, rotate: -90, scale: 0.4 }}
                    animate={{ opacity: 1, rotate: 0, scale: 1 }}
                    exit={{ opacity: 0, rotate: 90, scale: 0.4 }}
                    transition={ICON_SPRING}
                  >
                    <Icon className="size-4" />
                  </m.span>
                </AnimatePresence>
              </span>
              <SidebarLabel>{label}</SidebarLabel>
            </m.button>
          </SidebarMenuButton>
        </SidebarTooltip>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
