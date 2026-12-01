import { domAnimation, LazyMotion, MotionConfig } from "motion/react";
import { AppSidebar } from "@/client/components/app-sidebar";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/client/components/ui/sidebar";
import { readSidebarOpen } from "@/client/lib/sidebar-state";

export function App() {
  return (
    // strict にして、全体を読み込む `motion.*` を使えないようにする。軽い `m.*` だけを使う。
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">
        <SidebarProvider defaultOpen={readSidebarOpen(document.cookie)}>
          <AppSidebar />
          <SidebarInset className="duration-500 ease-out animate-in fade-in slide-in-from-bottom-2 md:border md:border-border/60">
            <header className="flex h-14 shrink-0 items-center px-3">
              <SidebarTrigger className="text-muted-foreground hover:text-foreground" />
            </header>
          </SidebarInset>
        </SidebarProvider>
      </MotionConfig>
    </LazyMotion>
  );
}
