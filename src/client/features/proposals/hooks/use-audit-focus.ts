import { type RefObject, useEffect, useRef } from "react";

import { takeFocusIntent } from "@/client/features/proposals/hooks/audit-treatment-store";
import {
  findMovedProposal,
  type FocusTarget,
  focusTargetAfterMove,
} from "@/client/features/proposals/lib/audit-view";
import type { AuditProposal } from "@/shared/api-types";

/** 畳んだ区画の見出しのボタンに付ける印。値は区画の名前。フォーカスを戻す先を見つけるため。 */
export const SECTION_HEADING_ATTRIBUTE = "data-audit-section-heading";

// 移し先の要素を探す。区画が閉じているなど、見つからなければ undefined。
function elementOf(root: HTMLElement, target: FocusTarget) {
  const selector =
    target.kind === "row"
      ? `[data-audit-treatment="${target.number}"]`
      : `[${SECTION_HEADING_ATTRIBUTE}="${target.section}"]`;
  return root.querySelector<HTMLElement>(selector) ?? undefined;
}

/**
 * 行が別の区画へ移った後に、フォーカスを移す。
 *
 * 行は、見送ると畳んだ区画へ、項目を作ると作業項目にした案の区画へ、選び直すと一覧へ移る。押していた選択欄が消えると、フォーカスが `body` に落ちる。
 * あなたが選んだ案が移り、フォーカスが落ちているときだけ、移す先を決めて(`focusTargetAfterMove`)移す。
 * 別の入口で移った案や、あなたがほかの所へ移したフォーカスは、動かさない。
 *
 * @param proposals いまの案。
 * @param root 改善の案の画面の本文の要素。移す先は、この中から探す。
 */
export function useAuditFocusAfterMove(
  proposals: readonly AuditProposal[],
  root: RefObject<HTMLElement | null>,
): void {
  const previous = useRef(proposals);
  useEffect(() => {
    const before = previous.current;
    previous.current = proposals;
    const found = findMovedProposal(before, proposals);
    const container = root.current;
    if (found === undefined || container === null) return;
    if (takeFocusIntent(Date.now()) !== found.moved) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const target = focusTargetAfterMove({
      before: found.left,
      moved: found.moved,
      to: found.to,
    });
    elementOf(container, target)?.focus();
  }, [proposals, root]);
}
