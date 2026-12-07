import { AnimatePresence, m } from "motion/react";
import type { ComponentType } from "react";

import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { ICON_SPRING } from "@/client/lib/motion";

/**
 * サイドバーのフッターの行の、状態が替わると回りながら入れ替わるアイコン。テーマの切替と「自動進行」が使う。
 *
 * 古いアイコンが回りながら縮んで消え、新しいアイコンが回りながら大きくなって現れる。最初の描画では動かさない。
 * 動きを減らす設定では、不透明度だけで入れ替える。
 *
 * @param swapKey アイコンを入れ替える合図。値が変わると、入れ替える。
 * @param icon 今の状態のアイコン。
 */
export function SwapIcon({
  swapKey,
  icon: Icon,
}: {
  swapKey: string;
  icon: ComponentType<{ className?: string }>;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <span className="relative grid size-4 shrink-0 place-items-center">
      <AnimatePresence initial={false}>
        <m.span
          key={swapKey}
          className="absolute inset-0 grid place-items-center"
          initial={{ opacity: 0, rotate: -90, scale: 0.4 }}
          animate={{ opacity: 1, rotate: 0, scale: 1 }}
          exit={{
            opacity: 0,
            // 動きを減らす設定では、回転と大きさが一瞬で変わって見えるので、不透明度だけで消す。
            ...(reduceMotion ? {} : { rotate: 90, scale: 0.4 }),
          }}
          transition={ICON_SPRING}
        >
          <Icon className="size-4" />
        </m.span>
      </AnimatePresence>
    </span>
  );
}
