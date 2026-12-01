import { domAnimation, LazyMotion, MotionConfig } from "motion/react";
import { AppSidebar } from "@/client/components/app-sidebar";
import { SidebarToggle } from "@/client/components/sidebar-toggle";
import { SidebarInset, SidebarProvider } from "@/client/components/ui/sidebar";
import { readSidebarOpen } from "@/client/lib/sidebar-state";

const MAIN_ID = "main-content";

export function App() {
  return (
    // strict にして、全体を読み込む `motion.*` を使えないようにする。軽い `m.*` だけを使う。
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">
        <a
          href={`#${MAIN_ID}`}
          // sr-only は余白を打ち消すので使わず、画面の上に隠しておく。
          className="fixed top-3 left-3 z-50 -translate-y-16 rounded-md bg-background px-3 py-2 text-sm font-medium text-foreground opacity-0 shadow-md ring-2 ring-ring outline-none transition focus:translate-y-0 focus:opacity-100"
        >
          Skip to content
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
              {/* 見える見出しは、ページの中身ができたときに置く。 */}
              <h1 className="sr-only">AFK Factory</h1>
            </header>
          </SidebarInset>
        </SidebarProvider>
      </MotionConfig>
    </LazyMotion>
  );
}
