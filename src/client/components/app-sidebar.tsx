import { createLink, useMatchRoute } from "@tanstack/react-router";
import {
  ListTodoIcon,
  type LucideIcon,
  SearchIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { AnimatePresence, m, type Variants } from "motion/react";
import type { ReactNode } from "react";

import { LogoMark } from "@/client/components/logo-mark";
import { Shortcut } from "@/client/components/shortcut";
import { SidebarLabel } from "@/client/components/sidebar-label";
import { SidebarTooltip } from "@/client/components/sidebar-tooltip";
import { ThemeToggle } from "@/client/components/theme-toggle";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/client/components/ui/sidebar";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { EASE_OUT, SELECTION_FADE, tapMotion } from "@/client/lib/motion";

const container: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.08, delayChildren: 0.05 } },
};

const item: Variants = {
  hidden: { opacity: 0, x: -12 },
  visible: { opacity: 1, x: 0, transition: { duration: 0.45, ease: EASE_OUT } },
};

// 押下の反応を付けるため、TanStack の Link を motion の要素で作る。
const MotionLink = createLink(m.a);

function Reveal({ children }: { children: ReactNode }) {
  return <m.div variants={item}>{children}</m.div>;
}

function Brand() {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        {/* ロゴは見れば分かり、右に出すとメイン側の開閉ボタンを覆うので、ツールチップを付けない。 */}
        <SidebarMenuButton size="lg" asChild>
          <MotionLink to="/" {...tapMotion(reduceMotion)}>
            <span className="grid aspect-square size-8 shrink-0 place-items-center rounded-lg bg-sidebar-foreground text-sidebar shadow-sm">
              <LogoMark className="size-5" />
            </span>
            <SidebarLabel>
              <span className="font-semibold tracking-tight">AFK Factory</span>
            </SidebarLabel>
          </MotionLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function CommandPaletteButton() {
  const { setOpen } = useCommandPalette();
  const reduceMotion = usePrefersReducedMotion();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        {/* 畳んだときのツールチップでも、ショートカットを一緒に知らせる。 */}
        <SidebarTooltip
          content={
            <span className="flex items-center gap-2">
              検索と操作
              <Shortcut letter="k" />
            </span>
          }
        >
          <SidebarMenuButton asChild className="text-muted-foreground">
            <m.button
              type="button"
              onClick={() => setOpen(true)}
              {...tapMotion(reduceMotion)}
            >
              <SearchIcon />
              <SidebarLabel>検索と操作</SidebarLabel>
              <Shortcut
                letter="k"
                className="ml-auto group-data-[collapsible=icon]:hidden"
              />
            </m.button>
          </SidebarMenuButton>
        </SidebarTooltip>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/**
 * サイドバーの移動先の項目。選ばれているときは、アクセント色の淡い地と色付きのアイコンを出す。
 */
function SidebarNavLink({
  to,
  icon: Icon,
  label,
  isActive,
}: {
  to: "/" | "/settings";
  icon: LucideIcon;
  label: string;
  isActive: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarTooltip content={label}>
          <SidebarMenuButton
            asChild
            isActive={isActive}
            // 部品の既定の選択色(灰色)を、アクセント色の淡い地と色付きのアイコンに替える。
            // 地は下の要素で描くので、ボタン自身の地は付けない。
            className="relative isolate data-[active=true]:bg-transparent data-[active=true]:font-semibold data-[active=true]:text-sidebar-foreground data-[active=true]:[&>svg]:text-primary-text"
          >
            <MotionLink
              to={to}
              aria-current={isActive ? "page" : undefined}
              {...tapMotion(reduceMotion)}
            >
              {/* 選ばれた瞬間だけふっと現れる地。色は CSS の値なので、アクセント色の切替では同じフレームで変わる。 */}
              <AnimatePresence initial={false}>
                {isActive && (
                  <m.span
                    aria-hidden="true"
                    className="absolute inset-0 -z-10 rounded-md bg-sidebar-selected"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={SELECTION_FADE}
                  />
                )}
              </AnimatePresence>
              <Icon />
              <SidebarLabel>{label}</SidebarLabel>
            </MotionLink>
          </SidebarMenuButton>
        </SidebarTooltip>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function WorkItemsLink() {
  const matchRoute = useMatchRoute();
  // 詳細からも、一覧に属する画面として選ばれた状態にする。
  const isActive = Boolean(
    matchRoute({ to: "/" }) || matchRoute({ to: "/items/$id" }),
  );

  return (
    <SidebarNavLink
      to="/"
      icon={ListTodoIcon}
      label="作業項目"
      isActive={isActive}
    />
  );
}

function SettingsLink() {
  const matchRoute = useMatchRoute();
  const isActive = Boolean(matchRoute({ to: "/settings" }));

  return (
    <SidebarNavLink
      to="/settings"
      icon={SlidersHorizontalIcon}
      label="設定"
      isActive={isActive}
    />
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
          <Reveal>
            <CommandPaletteButton />
          </Reveal>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <Reveal>
              <WorkItemsLink />
            </Reveal>
          </SidebarGroup>
        </SidebarContent>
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
