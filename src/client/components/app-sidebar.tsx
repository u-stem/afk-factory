import { createLink, useMatchRoute } from "@tanstack/react-router";
import { SearchIcon, SlidersHorizontalIcon } from "lucide-react";
import {
  AnimatePresence,
  m,
  type Transition,
  type Variants,
} from "motion/react";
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
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/client/components/ui/sidebar";
import { useCommandPalette } from "@/client/hooks/use-command-palette";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

const container: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.08, delayChildren: 0.05 } },
};

const item: Variants = {
  hidden: { opacity: 0, x: -12 },
  visible: { opacity: 1, x: 0, transition: { duration: 0.45, ease: EASE_OUT } },
};

// テーマ切替ボタンと同じ、押し込まれる反応。サイドバーのボタンの手触りをそろえる。
const TAP = { scale: 0.96 };

const SELECTION_FADE: Transition = { duration: 0.15, ease: EASE_OUT };

// 押下の反応を付けるため、TanStack の Link を motion の要素で作る。
const MotionLink = createLink(m.a);

function Reveal({ children }: { children: ReactNode }) {
  return <m.div variants={item}>{children}</m.div>;
}

function Brand() {
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarTooltip content="AFK Factory">
          <SidebarMenuButton size="lg" asChild>
            <MotionLink to="/" whileTap={TAP}>
              <span className="grid aspect-square size-8 shrink-0 place-items-center rounded-lg bg-sidebar-foreground text-sidebar shadow-sm">
                <LogoMark className="size-5" />
              </span>
              <SidebarLabel>
                <span className="font-semibold tracking-tight">
                  AFK Factory
                </span>
              </SidebarLabel>
            </MotionLink>
          </SidebarMenuButton>
        </SidebarTooltip>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function CommandPaletteButton() {
  const { setOpen } = useCommandPalette();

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
              whileTap={TAP}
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

function SettingsLink() {
  const matchRoute = useMatchRoute();
  const isActive = Boolean(matchRoute({ to: "/settings" }));

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarTooltip content="設定">
          <SidebarMenuButton
            asChild
            isActive={isActive}
            // 部品の既定の選択色(灰色)を、アクセント色の淡い地と色付きのアイコンに替える。
            // 地は下の要素で描くので、ボタン自身の地は付けない。
            className="relative isolate data-[active=true]:bg-transparent data-[active=true]:font-semibold data-[active=true]:text-sidebar-foreground data-[active=true]:[&>svg]:text-primary-text"
          >
            <MotionLink
              to="/settings"
              aria-current={isActive ? "page" : undefined}
              whileTap={TAP}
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
              <SlidersHorizontalIcon />
              <SidebarLabel>設定</SidebarLabel>
            </MotionLink>
          </SidebarMenuButton>
        </SidebarTooltip>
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
          <Reveal>
            <CommandPaletteButton />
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
