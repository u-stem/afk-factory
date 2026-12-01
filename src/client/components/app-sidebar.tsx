import { FactoryIcon } from "lucide-react";
import { m, type Variants } from "motion/react";
import type { ReactNode } from "react";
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
          <a href="/">
            <span className="relative grid aspect-square size-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-linear-to-br from-sidebar-primary to-sidebar-primary/70 text-sidebar-primary-foreground shadow-sm ring-1 ring-sidebar-primary/30 ring-inset">
              <FactoryIcon className="size-4" />
              <span className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-white/15" />
            </span>
            <SidebarLabel>
              <span className="font-semibold tracking-tight">AFK Factory</span>
            </SidebarLabel>
          </a>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function AppSidebar() {
  return (
    <Sidebar variant="inset" collapsible="icon">
      <m.nav
        aria-label="Main"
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
            <ThemeToggle />
          </Reveal>
        </SidebarFooter>
      </m.nav>
      <SidebarRail />
    </Sidebar>
  );
}
