import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import {
  type BarShrink,
  carriedTo,
  nextBarShrink,
  wideAt,
} from "@/client/lib/bar-shrink";
import { restsWhereItWasPut } from "@/client/lib/own-scroll";
import { arrivesBySwipe } from "@/client/lib/swipe-arrival";

/**
 * スマホの下の帯を、本文を下へ流すと縮め、上へ少し戻すと元に戻す。広い幅では、何も見ない。
 *
 * 画面かタブを移ったら、元の大きさから始める。タブを払って着いたときだけは、見えているものを動かさないので、大きさも保つ。
 * 移った直後のスクロールは、前に見ていた位置へ戻す動きなので、大きさを変えない。作業ログが、増えた行に付いていく動きも同じである。
 * キーボードで帯の中を選んでいる間は、縮めない。今いる所が見えなくなるため。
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

  useLayoutEffect(() => {
    apply(onPhone && arrivesBySwipe(path) ? state.current : wideAt(0));
  }, [onPhone, path, apply]);

  useEffect(() => {
    if (!onPhone) return;
    let arriving = true;
    const keepsWide = () =>
      byKeyboard.current &&
      document.querySelector("[data-bottom-bar] :focus") !== null;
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
    };
  }, [onPhone, apply]);

  const small = smallOn === path;
  const widen = useCallback(() => apply(wideAt(window.scrollY)), [apply]);
  const onFocus = useCallback(() => {
    if (byKeyboard.current) widen();
  }, [widen]);

  return { small, widen, onFocus };
}
