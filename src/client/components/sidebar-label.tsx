import { m, type Transition } from "motion/react";
import type { ReactNode } from "react";

import { useSidebar } from "@/client/components/ui/sidebar";
import { EASE_OUT } from "@/client/lib/motion";

const LABEL_TRANSITION: Transition = {
  duration: 0.2,
  ease: EASE_OUT,
};

/** サイドバーを畳むと消え、開くと現れる文字。 */
export function SidebarLabel({ children }: { children: ReactNode }) {
  const { state, isMobile } = useSidebar();
  const hidden = state === "collapsed" && !isMobile;

  return (
    <m.span
      className="truncate"
      initial={false}
      animate={hidden ? { opacity: 0, x: -6 } : { opacity: 1, x: 0 }}
      transition={LABEL_TRANSITION}
    >
      {children}
    </m.span>
  );
}
