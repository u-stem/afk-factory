import { type RefObject, useEffect, useRef } from "react";

import { takeFocusIntent } from "@/client/features/proposals/hooks/audit-treatment-store";
import {
  findMovedProposal,
  type FocusTarget,
  focusTargetAfterMove,
  proposalGroups,
} from "@/client/features/proposals/lib/audit-view";
import type { AuditProposal } from "@/shared/api-types";

/** 見送った案の区画の見出しのボタンに付ける印。フォーカスを戻す先を見つけるため。 */
export const DISMISSED_HEADING_ATTRIBUTE = "data-audit-dismissed-heading";

// 移し先の要素を探す。区画が閉じているなど、見つからなければ undefined。
function elementOf(root: HTMLElement, target: FocusTarget) {
  const selector =
    target.kind === "row"
      ? `[data-audit-treatment="${target.number}"]`
      : `[${DISMISSED_HEADING_ATTRIBUTE}]`;
  return root.querySelector<HTMLElement>(selector) ?? undefined;
}

/**
 * 行が別の区画へ移った後に、フォーカスを移す。
 *
 * 行は、見送ると畳んだ区画へ、見送りから選び直すと一覧へ移る。押していた選択欄が消えると、フォーカスが `body` に落ちる。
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
      hasDismissedGroup: proposalGroups(proposals).dismissed.length > 0,
    });
    elementOf(container, target)?.focus();
  }, [proposals, root]);
}
