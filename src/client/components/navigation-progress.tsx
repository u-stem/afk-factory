import { type AnyRouter, useRouterState } from "@tanstack/react-router";
import { AnimatePresence, m } from "motion/react";

import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { EASE_OUT, SELECTION_FADE } from "@/client/lib/motion";
import { isNavigating, waitsInSkeleton } from "@/client/lib/navigation-state";

// 待つ間に、線が伸びる先と時間。終わりの見えない待ちなので、速く伸びてから、ゆっくり近づく曲線にして、終わりの手前で止まって見えないようにする。
const GROW = { scaleX: 0.9, transition: { duration: 8, ease: EASE_OUT } };

/**
 * 画面を移る間、画面の最上端に出る、細い進み具合の線。
 *
 * 移り先の読み込みの間は、前の画面を出したままにするので、押したのに何も起きていないように見える。それを防ぐ。
 * 待ちが少し続いたときだけ出す(`usePendingDelay`)。速い移動では、何も出さない。
 * 移り先が骨組みを持つ画面(統計)では、線を出さず、骨組みに任せる(`waitsInSkeleton`)。
 * 最初の読み込みでは、枠がまだないので、空の画面の上に同じ線を出す。そのため、ルーターの外に置く。
 * 画面に貼り付けて高さを取らないので、周りの要素を動かさない。色はアクセント色。
 * 終わったら、右端まで伸びてから薄く消える。動きを減らす設定では、伸びる動きはなく、不透明度だけで消える。
 *
 * 読み上げには、値を持たない進み具合(`role="progressbar"`)として伝える。読み上げの領域ではないので、出入りは読み上げない。
 *
 * @param router 位置を見るルーター。ルーターの外に置くため、文脈ではなく渡す。
 */
export function NavigationProgress({ router }: { router: AnyRouter }) {
  const navigating = useRouterState({
    router,
    select: (state) =>
      isNavigating(state.location.href, state.resolvedLocation?.href) &&
      !waitsInSkeleton({
        shellReady: state.matches[0]?.status === "success",
        targets: router.getMatchedRoutes(state.location.pathname).matchedRoutes,
      }),
  });
  const shown = usePendingDelay(navigating);
  const reduceMotion = usePrefersReducedMotion();
  return (
    <AnimatePresence>
      {shown && (
        <m.div
          role="progressbar"
          aria-label="読み込み中"
          className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 origin-left bg-primary"
          initial={{ scaleX: 0 }}
          animate={GROW}
          exit={
            reduceMotion
              ? { opacity: 0, transition: SELECTION_FADE }
              : {
                  scaleX: 1,
                  opacity: 0,
                  transition: {
                    scaleX: SELECTION_FADE,
                    opacity: { ...SELECTION_FADE, delay: 0.1 },
                  },
                }
          }
        />
      )}
    </AnimatePresence>
  );
}
