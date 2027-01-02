import { type RefObject, useLayoutEffect, useState } from "react";

// 窓の上へ過ぎた要素も、見えているものとして扱うための、上の余り。どれだけ長い画面でも足りる長さにする。
const FAR_ABOVE = "1000000px";

/**
 * 要素が、まだ窓の下にあって見えないかを返す。見える所まで流すと偽になり、上へ過ぎても偽のままである。
 *
 * 窓の下端が何かでふさがれていれば、要素の `scroll-margin-bottom` に、その高さを付けておく。その分だけ上に来るまでを、見えないとみなす。
 *
 * @param ref 調べる要素。
 * @param watches 調べるか。偽の間は、偽を返す。
 */
export function useBelowWindow(
  ref: RefObject<HTMLElement | null>,
  watches: boolean,
): boolean {
  const [below, setBelow] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!watches || element === null) return;
    const covered =
      Number.parseFloat(getComputedStyle(element).scrollMarginBottom) || 0;
    // 縦の位置だけで決める。横へ払われたときや、まだ伸びきらない箱に切られているときも、交わらなくなるため。
    const measure = () =>
      setBelow(
        element.getBoundingClientRect().top >= window.innerHeight - covered,
      );
    // 見張りの最初の知らせは、描いた後に届く。開いた直後にちらつかないよう、描く前にも測る。
    measure();
    const observer = new IntersectionObserver(measure, {
      rootMargin: `${FAR_ABOVE} 0px ${-covered}px 0px`,
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      setBelow(false);
    };
  }, [ref, watches]);
  return below;
}
