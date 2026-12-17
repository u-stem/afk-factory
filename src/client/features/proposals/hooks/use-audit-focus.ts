import { type RefObject, useEffect, useRef } from "react";

import {
  currentAddRow,
  setPendingMove,
} from "@/client/features/proposals/hooks/audit-focus-store";
import {
  focusCandidatesAfterReload,
  type FocusedRow,
  focusMoveNow,
  type FocusTarget,
  rowNumberOf,
} from "@/client/features/proposals/lib/audit-view";
import { focusMainHeading, isFocusLost } from "@/client/lib/main-content";
import type { AuditProposal } from "@/shared/api-types";

/** 案の行(`li`)に付ける印。値は案の番号。行の中にフォーカスがあったかを、見つけるため。 */
export const ROW_ATTRIBUTE = "data-audit-row";

/** 畳んだ区画の見出しのボタンに付ける印。値は区画の名前。フォーカスを戻す先を見つけるため。 */
export const SECTION_HEADING_ATTRIBUTE = "data-audit-section-heading";

// 移し先の要素を探す。区画が閉じているなど、見つからなければ undefined。
function elementOf(root: ParentNode, target: FocusTarget) {
  if (target.kind === "main-heading") return undefined;
  const selector =
    target.kind === "row"
      ? `[data-audit-treatment="${target.number}"]`
      : `[${SECTION_HEADING_ATTRIBUTE}="${target.section}"]`;
  return root.querySelector<HTMLElement>(selector) ?? undefined;
}

/**
 * 候補のうち、画面にある最初のものへ、フォーカスを移す。どれもなければ、本文の見出しへ移す。
 *
 * スクロールはしない。移し先は、行が消えた場所の近くで、ふつうは画面の中にある。
 *
 * @param candidates 先に試す順の候補(`focusCandidatesAfterReload`)。
 * @param root 移し先を探す範囲。
 */
export function moveFocusTo(
  candidates: readonly FocusTarget[],
  root: ParentNode,
): void {
  for (const candidate of candidates) {
    const element = elementOf(root, candidate);
    if (element !== undefined) {
      element.focus({ preventScroll: true });
      return;
    }
  }
  focusMainHeading();
}

/**
 * 行が別の区画へ移った後に、フォーカスを移す。
 *
 * 行は、見送ると畳んだ区画へ、項目を作ると作業項目にした案の区画へ、選び直すと一覧へ移る。
 * 行の中のボタンや選択欄が消えると、フォーカスが行き場を失う。
 *
 * 行の中でフォーカスを受けたか、押された最後の行の番号を、その時刻と一緒に覚えておく(`focusin` と `pointerdown`)。
 * 読み直しで、その行が別の区画へ移り、フォーカスが行き場を失っていれば、移す先を決めて(`focusCandidatesAfterReload`)移す。
 * 覚えてから30秒を過ぎた行は、動かさない。
 * 別の入口で移った案でも、その行にフォーカスがあったなら、同じに移す。
 * あなたがほかの所へ移したフォーカスは、行き場を失っていないので、動かさない。
 *
 * 「作業項目を足す」のダイアログが開いている間は、フォーカスがダイアログにあるので、移さない。
 * 代わりに、ダイアログを開いた行について、移し先を決めて置く(`setPendingMove`)。
 * ダイアログが閉じ終えたときに、その移し先へ移す(`finishAddFromRow`)。
 * ダイアログが閉じた後に読み直されたときと、同じ移し先になる。
 * 置いた移し先は、時間では捨てない。ダイアログは、長く開いたままのことがある。
 * ダイアログを開いた行は、開いた時刻を覚えた時刻とみなさず、いつも新しいものとして決める。
 *
 * @param proposals いまの案。
 * @param root 改善の案の画面の本文の要素。移す先は、この中から探す。
 */
export function useAuditFocusAfterMove(
  proposals: readonly AuditProposal[],
  root: RefObject<HTMLElement | null>,
): void {
  const previous = useRef(proposals);
  // 行の中で、最後にフォーカスを受けたか、押された行。
  const focusedRow = useRef<FocusedRow | undefined>(undefined);

  useEffect(() => {
    const container = root.current;
    if (container === null) return;
    const remember = (event: Event) => {
      const { target } = event;
      if (!(target instanceof Element)) return;
      const row = target.closest(`[${ROW_ATTRIBUTE}]`);
      const number = rowNumberOf(row?.getAttribute(ROW_ATTRIBUTE));
      if (number !== undefined) focusedRow.current = { number, at: Date.now() };
    };
    // 押したことも、覚える。選択欄をマウスで開くと、フォーカスは行の外に描く選択肢の一覧へ直に移り、
    // 行の中の `focusin` が一度も起きないまま、選んだ後に行が消えるため(Chrome で確かめた)。
    container.addEventListener("focusin", remember);
    container.addEventListener("pointerdown", remember);
    return () => {
      container.removeEventListener("focusin", remember);
      container.removeEventListener("pointerdown", remember);
    };
  }, [root]);

  useEffect(() => {
    const before = previous.current;
    previous.current = proposals;
    const container = root.current;
    if (container === null) return;
    const now = Date.now();
    const addRow = currentAddRow();
    if (addRow !== undefined) {
      const forDialog = focusCandidatesAfterReload({
        before,
        after: proposals,
        focusedRow: { number: addRow, at: now },
        now,
      });
      if (forDialog.length > 0) setPendingMove(forDialog);
    }
    const move = focusMoveNow(
      focusCandidatesAfterReload({
        before,
        after: proposals,
        focusedRow: focusedRow.current,
        now,
      }),
      isFocusLost(document.activeElement),
    );
    if (move.length === 0) return;
    // 移した先の行が、新しくフォーカスを受ける。古い行は、忘れる。
    focusedRow.current = undefined;
    moveFocusTo(move, container);
  }, [proposals, root]);
}
