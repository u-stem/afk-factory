import { useLayoutEffect, useRef, useState } from "react";

type DescriptionTab = "write" | "preview";

/**
 * 説明の欄の「書く」と「プレビュー」の状態と、切り替えた後のフォーカスを扱う。
 *
 * 保存やキーボードのショートカットから切り替えるので、欄の部品(`DescriptionField`)の外に持つ。
 *
 * @param getTextarea 説明の入力欄を返す関数。描画のたびに ref で登録した要素を読む。
 * @returns 選ばれたタブと、それを変える関数。
 *   `changeTab` はフォーカスを動かさずに切り替える(タブを押したとき)。
 *   `showTab` は切り替えて、「書く」なら入力欄へ、「プレビュー」ならタブへフォーカスを移す。
 *   `returnToWrite` は「書く」へ戻す。引数が true なら、戻した後に入力欄へフォーカスを移す。
 */
export function useDescriptionTabs(
  getTextarea: () => HTMLTextAreaElement | null,
) {
  // 説明の欄で選ばれているタブ。
  const [tab, setTab] = useState<DescriptionTab>("write");
  // プレビューの枠の高さ。「プレビュー」へ移る瞬間の入力欄の高さに固定する。
  const [previewHeight, setPreviewHeight] = useState<number | undefined>(
    undefined,
  );
  // 「書く」の入力欄が、消える動きを終えたか。終えたら、レイアウトからも外す。
  const [writeFaded, setWriteFaded] = useState(false);
  const previewTabRef = useRef<HTMLButtonElement | null>(null);
  // 切り替えが描かれた後に、フォーカスを置く先。「書く」は入力欄、「プレビュー」はタブ。
  const focusAfterSwitch = useRef<DescriptionTab | undefined>(undefined);

  const focusTarget = (target: DescriptionTab) => {
    if (target === "preview") {
      previewTabRef.current?.focus();
      return;
    }
    const textarea = getTextarea();
    if (textarea === null) return;
    textarea.focus();
    // 文字の末尾にカーソルを置く。
    const end = textarea.value.length;
    textarea.setSelectionRange(end, end);
  };

  const changeTab = (next: DescriptionTab) => {
    if (next === "preview") setWriteFaded(false);
    const textarea = getTextarea();
    if (next === "preview" && textarea !== null) {
      // 入力欄の高さは、中身で決まる(field-sizing)。transform に影響されない used value を読む。
      const height = Number.parseFloat(getComputedStyle(textarea).height);
      // 測れなかったときは、固定しない(NaN を style に渡さない)。
      setPreviewHeight(Number.isFinite(height) ? height : undefined);
    }
    setTab(next);
  };

  const showTab = (next: DescriptionTab) => {
    if (next === tab) {
      focusTarget(next);
      return;
    }
    focusAfterSwitch.current = next;
    changeTab(next);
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

  return {
    tab,
    setTab,
    changeTab,
    showTab,
    returnToWrite,
    previewHeight,
    writeFaded,
    setWriteFaded,
    previewTabRef,
  };
}

/** `useDescriptionTabs` の戻り値。欄の部品に渡す。 */
export type DescriptionTabs = ReturnType<typeof useDescriptionTabs>;
