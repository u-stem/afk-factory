import { m } from "motion/react";
import type { ReactNode } from "react";

import { useSidebar } from "@/client/components/ui/sidebar";
import { SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";

// 畳んだサイドバーか。スマホの幅の引き出しは、畳まない。
function useCollapsed(): boolean {
  const { state, isMobile } = useSidebar();
  return state === "collapsed" && !isMobile;
}

/** サイドバーを畳むと消え、開くと現れる文字。 */
export function SidebarLabel({ children }: { children: ReactNode }) {
  const hidden = useCollapsed();

  return (
    <m.span
      className="truncate"
      initial={false}
      animate={hidden ? { opacity: 0, x: -6 } : { opacity: 1, x: 0 }}
      transition={SIDEBAR_LABEL_TRANSITION}
    >
      {children}
    </m.span>
  );
}

/**
 * 項目の右端に置く、サイドバーを畳むと消え、開くと現れる飾り(スイッチなど)。
 *
 * 文字(`SidebarLabel`)と同じ動きで消える。畳んだ項目は、アイコンだけが残る。
 * 項目の押せる範囲は、外のボタンが受け持つので、この中身は操作を受けない。
 */
export function SidebarTrailing({ children }: { children: ReactNode }) {
  const hidden = useCollapsed();

  return (
    <m.span
      // 項目の最後の span は、文字を切るために overflow を隠す(sidebar.tsx)。スイッチの影まで切れるので、戻す。
      className="ml-auto flex shrink-0 items-center overflow-visible!"
      initial={false}
      animate={hidden ? { opacity: 0, x: -6 } : { opacity: 1, x: 0 }}
      transition={SIDEBAR_LABEL_TRANSITION}
    >
      {children}
    </m.span>
  );
}
