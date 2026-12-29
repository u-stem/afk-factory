import { useIsPresent } from "motion/react";
import { useEffect, useLayoutEffect, useRef } from "react";

import {
  focusScheduledCheck,
  focusScheduledCheckIfLost,
} from "@/client/features/products/lib/scheduled-check-focus";

/**
 * 点検の行が、フォーカスを持ったまま一覧から出ていくとき、フォーカスを移す。
 *
 * 行は、別のまとまりへ移るか(「要対応」から「登録した点検」へなど)、消える。移った先に同じ点検の行があれば、その名前へ、なければ画面の見出しへ移す。
 * 出ていく行は、縮む間も画面に残り、フォーカスを持ったまま外れる。外れるのを待つと、フォーカスがページの先頭に戻るので、出始めに移す。
 * 縮む間に閉じたダイアログが、出ていく行のボタンへフォーカスを戻すこともある。そのときは、外れる直前に覚えて、外れた後に移す。
 *
 * @param key 行を見分ける鍵(`scheduledCheckKey`)。
 * @returns 行の中の要素に付ける `rowRef` と、行が一覧にあるか `present`(出ていく間は偽)。
 */
export function useLeavingScheduledCheck(key: string) {
  const rowRef = useRef<HTMLDivElement>(null);
  const present = useIsPresent();
  useEffect(() => {
    if (!present && holdsFocus(rowRef.current)) focusScheduledCheck(key);
  }, [present, key]);
  useLayoutEffect(() => {
    const element = rowRef.current;
    return () => {
      if (holdsFocus(element)) focusScheduledCheckIfLost(key);
    };
  }, [key]);
  return { rowRef, present };
}

function holdsFocus(element: HTMLElement | null): boolean {
  return element?.closest("li")?.contains(document.activeElement) === true;
}
