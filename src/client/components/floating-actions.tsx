import type { ReactNode } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/client/lib/utils";

/**
 * スマホの幅で、下の帯のすぐ上の右に浮かせる、その画面の操作の並び。
 *
 * 帯は、どの画面でも、行き先のために残す。操作は、帯に混ぜずに、親指の届く、帯の上に置く。
 * 置いている間は、本文の終わりとトーストも、この並びを避ける(`index.css` の `data-floating-actions`)。
 * 幅に収まらなければ、折り返す。画面の外へはみ出させない。
 * 決める操作の帯(`DecisionBar`)が出ている間は、隠す。2段に重なって、文書を読む高さがなくなるためである。
 *
 * @param label 並びの、読み上げの名前。
 */
export function FloatingActions({
  label,
  children,
}: {
  label: string;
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
      )}
    >
      {children}
    </section>,
    document.body,
  );
}
