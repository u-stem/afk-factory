import { useLayoutEffect, useRef, useState } from "react";

import { focusInput } from "@/client/features/work-items/hooks/use-form-elements";

export type DescriptionTab = "write" | "preview";

/**
 * 説明の「書く」と「プレビュー」の状態と、切り替えた後のフォーカスを扱う。
 *
 * 切り替え(`DescriptionSwitch`)と、入れ替わる面(`WorkItemPaper`)は、離れた所に置く。保存とショートカットからも切り替える。
 *
 * @param getTextarea 説明の入力欄を返す関数。描画のたびに ref で登録した要素を読む。
 * @returns 選ばれたタブと、それを変える関数。
 *   `setTab` は、フォーカスを動かさずに切り替える(タブを押したとき)。
 *   `showTab` は切り替えて、「書く」なら入力欄へ、「プレビュー」ならタブへフォーカスを移す。
 *   `returnToWrite` は「書く」へ戻す。引数が true なら、戻した後に入力欄へフォーカスを移す。
 */
export function useDescriptionTabs(
  getTextarea: () => HTMLTextAreaElement | null,
) {
  const [tab, setTab] = useState<DescriptionTab>("write");
  const previewTabRef = useRef<HTMLButtonElement | null>(null);
  // 切り替えが描かれた後に、フォーカスを置く先。「書く」は入力欄、「プレビュー」はタブ。
  const focusAfterSwitch = useRef<DescriptionTab | undefined>(undefined);

  const focusTarget = (target: DescriptionTab) => {
    if (target === "preview") previewTabRef.current?.focus();
    else focusInput(getTextarea());
  };

  const showTab = (next: DescriptionTab) => {
    if (next === tab) {
      focusTarget(next);
      return;
    }
    focusAfterSwitch.current = next;
    setTab(next);
  };

  const returnToWrite = (focus: boolean) => {
    if (tab === "write") return;
    focusAfterSwitch.current = focus ? "write" : undefined;
    setTab("write");
  };

  // プレビュー中の入力欄は inert で、フォーカスを受けない。inert が外れるのは「書く」へ戻る描画なので、
  // その描画が終わってから移す。「プレビュー」のタブへ移すときも、同じ描画の後にそろえる。
  useLayoutEffect(() => {
    const target = focusAfterSwitch.current;
    if (target === undefined) return;
    focusAfterSwitch.current = undefined;
    focusTarget(target);
  }, [tab]);

  return { tab, setTab, showTab, returnToWrite, previewTabRef };
}

/** `useDescriptionTabs` の戻り値。切り替えと、入れ替わる面に渡す。 */
export type DescriptionTabs = ReturnType<typeof useDescriptionTabs>;
