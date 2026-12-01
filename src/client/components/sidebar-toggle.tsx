import { SidebarTrigger, useSidebar } from "@/client/components/ui/sidebar";

/** 開閉の状態を `aria-expanded` で伝える、サイドバーの開閉ボタン。 */
export function SidebarToggle() {
  const { isMobile, open, openMobile } = useSidebar();

  return (
    <SidebarTrigger
      aria-label="サイドバーを開閉"
      aria-expanded={isMobile ? openMobile : open}
      className="text-muted-foreground hover:text-foreground"
    />
  );
}
