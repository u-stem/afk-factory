import { Link, useMatchRoute } from "@tanstack/react-router";
import { SlidersHorizontalIcon } from "lucide-react";
import { m, type Variants } from "motion/react";
import type { ReactNode } from "react";
import { LogoMark } from "@/client/components/logo-mark";
import { SidebarLabel } from "@/client/components/sidebar-label";
import { ThemeToggle } from "@/client/components/theme-toggle";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/client/components/ui/sidebar";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

const container: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.08, delayChildren: 0.05 } },
};

const item: Variants = {
  hidden: { opacity: 0, x: -12 },
  visible: { opacity: 1, x: 0, transition: { duration: 0.45, ease: EASE_OUT } },
};

function Reveal({ children }: { children: ReactNode }) {
  return <m.div variants={item}>{children}</m.div>;
}

function Brand() {
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton size="lg" asChild tooltip="AFK Factory">
          <Link to="/">
            <span className="grid aspect-square size-8 shrink-0 place-items-center rounded-lg bg-sidebar-foreground text-sidebar shadow-sm">
              <LogoMark className="size-5" />
            </span>
            <SidebarLabel>
              <span className="font-semibold tracking-tight">AFK Factory</span>
            </SidebarLabel>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function SettingsLink() {
  const matchRoute = useMatchRoute();
  const isActive = Boolean(matchRoute({ to: "/settings" }));

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          asChild
          isActive={isActive}
          tooltip="設定"
          // 部品の既定の選択色(灰色)を、アクセント色の淡い地と色付きのアイコンに替える。
          className="data-[active=true]:bg-sidebar-selected data-[active=true]:font-semibold data-[active=true]:text-sidebar-foreground data-[active=true]:[&>svg]:text-primary-text"
        >
          <Link to="/settings" aria-current={isActive ? "page" : undefined}>
            <SlidersHorizontalIcon />
            <SidebarLabel>設定</SidebarLabel>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function AppSidebar() {
  return (
    <Sidebar variant="inset" collapsible="icon">
      <m.nav
        aria-label="メイン"
        className="flex h-full flex-col"
        variants={container}
        initial="hidden"
        animate="visible"
      >
        <SidebarHeader>
          <Reveal>
            <Brand />
          </Reveal>
        </SidebarHeader>
        <SidebarContent />
        <SidebarFooter>
          <Reveal>
            <SettingsLink />
          </Reveal>
          <Reveal>
            <ThemeToggle />
          </Reveal>
        </SidebarFooter>
      </m.nav>
      <SidebarRail aria-label="サイドバーを開閉" title="サイドバーを開閉" />
    </Sidebar>
  );
}
