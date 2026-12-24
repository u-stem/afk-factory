import { useIsPresent } from "motion/react";
import { useEffect, useRef } from "react";

import { focusScheduledChecksHeading } from "@/client/features/products/lib/scheduled-check-focus";

/**
 * 定期の確認の行が一覧から出ていくとき、行の中にあるフォーカスを、節の見出しへ移す。
 *
 * 出ていく行は、縮む間も画面に残り、フォーカスを持ったまま外れる。外れるのを待つと、フォーカスがページの先頭に戻るので、出始めに移す。
 *
 * @returns 行の名前の要素に付ける `nameRef` と、行が一覧にあるか `present`(出ていく間は偽)。
 */
export function useLeavingScheduledCheck() {
  const nameRef = useRef<HTMLParagraphElement>(null);
  const present = useIsPresent();
  useEffect(() => {
    if (present) return;
    const row = nameRef.current?.closest("li");
    if (row?.contains(document.activeElement)) focusScheduledChecksHeading();
  }, [present]);
  return { nameRef, present };
}
