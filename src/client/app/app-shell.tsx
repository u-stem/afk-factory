import { Outlet, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { AppSidebar } from "@/client/components/app-sidebar";
import { CommandPalette } from "@/client/components/command-palette";
import { SidebarToggle } from "@/client/components/sidebar-toggle";
import { SidebarInset, SidebarProvider } from "@/client/components/ui/sidebar";
import { readSidebarOpen } from "@/client/lib/sidebar-state";

const MAIN_ID = "main-content";

/** どの画面にも共通する枠。画面を移っても作り直さない。 */
export function AppShell() {
  const router = useRouter();

  useEffect(
    () =>
      router.subscribe("onRendered", ({ fromLocation, pathChanged }) => {
        // 最初の読み込みでは動かさない。画面を移ったときだけ、新しい画面の見出しへ移し、
        // 読み上げソフトに移動を伝える。
        if (fromLocation === undefined || !pathChanged) return;
        document
          .querySelector<HTMLElement>(`#${MAIN_ID} h1`)
          ?.focus({ preventScroll: true });
      }),
    [router],
  );

  return (
    <>
      <a
        href={`#${MAIN_ID}`}
        // sr-only は余白を打ち消すので使わず、画面の上に隠しておく。
        className="fixed top-3 left-3 z-50 -translate-y-16 rounded-md bg-background px-3 py-2 text-sm font-medium text-foreground opacity-0 shadow-md ring-2 ring-ring outline-none transition focus:translate-y-0 focus:opacity-100"
      >
        本文へ移動
      </a>
      <SidebarProvider defaultOpen={readSidebarOpen(document.cookie)}>
        <AppSidebar />
        <SidebarInset
          // スキップリンクで移ったフォーカスを受け取るため。
          id={MAIN_ID}
          tabIndex={-1}
          className="duration-500 ease-out outline-none animate-in fade-in slide-in-from-bottom-2 md:border md:border-border/60"
        >
          <header className="flex h-14 shrink-0 items-center px-3">
            <SidebarToggle />
          </header>
          {/* 見出し(h1)は、各画面が1つずつ持つ。 */}
          <Outlet />
        </SidebarInset>
        <CommandPalette />
      </SidebarProvider>
    </>
  );
}
