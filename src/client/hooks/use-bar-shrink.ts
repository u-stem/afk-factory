import { useCallback, useEffect, useRef, useState } from "react";

import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import {
  type BarShrink,
  carriedTo,
  nextBarShrink,
  wideAt,
} from "@/client/lib/bar-shrink";
import { restsWhereItWasPut } from "@/client/lib/own-scroll";

// 人が決める操作の帯(`DecisionBar`)。画面の幅いっぱいなので、縮めても、空いた所へ降ろせない。
// 隣のタブに用意しているだけの帯(`inert` の中)は、出ていないので、数えない。
const hasDecisionBar = () =>
  document.querySelector("[data-decision-bar]:not([inert] *)") !== null;

/**
 * スマホの下の帯を、本文を下へ流すと縮め、上へ少し戻すと元に戻す。広い幅では、何も見ない。
 *
 * 画面かタブを移ったら、元の大きさから始める。
 * 移った直後のスクロールは、前に見ていた位置へ戻す動きなので、大きさを変えない。作業ログが、増えた行に付いていく動きも同じである。
 * 次の間は、縮めない。
 * - 決める操作の帯が出ている間。縮んでいる間に現れたら、元に戻す
 * - キーボードで、帯の中を選んでいる間。今いる所が見えなくなるため
 *
 * @param path 見ている画面のパス。
 * @returns `small` は縮めるか。`widen` は、元の大きさに戻す。`onFocus` は、帯に渡す。
 */
export function useBarShrink(path: string): {
  readonly small: boolean;
  readonly widen: () => void;
  readonly onFocus: () => void;
} {
  const onPhone = usePhoneWidth();
  // 縮めた画面のパスを持つ。移った先を最初に描くときから、元の大きさにするため。
  const [smallOn, setSmallOn] = useState<string | null>(null);
  const state = useRef<BarShrink>(wideAt(0));
  // 指で押した後も、フォーカスは帯に残る。それでは止めないよう、キーボードで選んだかを覚える。
  const byKeyboard = useRef(false);

  const apply = useCallback(
    (next: BarShrink) => {
      state.current = next;
      setSmallOn(next.small ? path : null);
    },
    [path],
  );

  useEffect(() => {
    if (!onPhone) return;
    let arriving = true;
    const keepsWide = () =>
      hasDecisionBar() ||
      (byKeyboard.current &&
        document.querySelector("[data-bottom-bar] :focus") !== null);
    const onScroll = () => {
      const y = window.scrollY;
      const end = document.documentElement.scrollHeight - window.innerHeight;
      const next =
        arriving || restsWhereItWasPut(y)
          ? carriedTo(state.current, y)
          : nextBarShrink(state.current, y, end);
      arriving = false;
      apply(next.small && keepsWide() ? wideAt(y) : next);
    };
    const onKeyDown = () => {
      byKeyboard.current = true;
    };
    const onPointerDown = () => {
      byKeyboard.current = false;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      apply(wideAt(0));
    };
  }, [onPhone, apply]);

  const small = smallOn === path;
  const widen = useCallback(() => apply(wideAt(window.scrollY)), [apply]);
  useEffect(() => {
    if (!small) return;
    const observer = new MutationObserver(() => {
      if (hasDecisionBar()) widen();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [small, widen]);
  const onFocus = useCallback(() => {
    if (byKeyboard.current) widen();
  }, [widen]);

  return { small, widen, onFocus };
}
