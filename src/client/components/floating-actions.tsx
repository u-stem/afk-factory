import type { ReactNode } from "react";
import { createPortal } from "react-dom";

import { BAR_SHRINK_MOTION } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * スマホの幅で、下の帯のすぐ上の右に浮かせる、その画面の操作の並び。
 *
 * 帯は、どの画面でも、行き先のために残す。操作は、帯に混ぜずに、親指の届く、帯の上に置く。
 * 置いている間は、本文の終わりとトーストも、この並びを避ける(`index.css` の `data-floating-actions`)。
 * 幅に収まらなければ、折り返す。画面の外へはみ出させない。
 * 本文を流して帯が縮んでいる間は、帯と一緒に下がる。
 * 決める操作の帯(`DecisionBar`)が出ている間は、隠す。2段に重なって、文書を読む高さがなくなるためである。
 *
 * @param label 並びの、読み上げの名前。
 * @param joinsBar 帯が縮んでいる間に、帯と質問のボタンの間へ降ろすか。幅 320px でも、間に収まる並びだけで真にする。
 */
export function FloatingActions({
  label,
  joinsBar = false,
  children,
}: {
  label: string;
  joinsBar?: boolean;
  children: ReactNode;
}) {
  // 本文の領域は、起動したときにせり上がる。その中に置くと、画面ではなく本文を基準にした位置に、一瞬ずれる。
  return createPortal(
    <section
      aria-label={label}
      data-floating-actions
      className={cn(
        "fixed right-4 bottom-(--floating-actions-bottom) z-30 flex max-w-[calc(100vw-2rem)] flex-wrap items-center justify-end gap-2 md:hidden",
        "in-[:root:has([data-decision-bar]:not([inert]_*))]:hidden",
        "transition-[translate]",
        BAR_SHRINK_MOTION,
        joinsBar
          ? [
              // 質問のボタンの左へ寄せ、真ん中を、帯の真ん中に合わせる。2.875rem は操作の高さ、0.625rem は、帯との間である。
              "max-[30rem]:in-[:root:has([data-bottom-bar][data-small])]:-translate-x-[calc(var(--bottom-bar-small)+0.625rem)] max-[30rem]:in-[:root:has([data-bottom-bar][data-small])]:translate-y-[calc(var(--bottom-bar-height)+0.625rem-(var(--bottom-bar-small)-2.875rem)/2)]",
              // 30rem は、帯の幅の上限(28rem)と両端の余白である。これより広いと、帯は真ん中に寄り、画面の右端に置く操作とは並ばない。
              "min-[30rem]:in-[:root:has([data-bottom-bar][data-small])]:translate-y-[calc(var(--bottom-bar-height)-var(--bottom-bar-small))]",
            ]
          : "in-[:root:has([data-bottom-bar][data-small])]:translate-y-[calc(var(--bottom-bar-height)-var(--bottom-bar-small))]",
      )}
    >
      {children}
    </section>,
    document.body,
  );
}
