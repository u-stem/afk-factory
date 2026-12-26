import { type RefObject, useEffect, useState } from "react";

/**
 * 要素が、画面の上に留まる帯の下へ、すっかり隠れたかを返す。見出しが隠れた後に、帯へ題を出すのに使う。
 *
 * スクロールのたびに測らず、要素が境を越えたときだけ描き直す(`IntersectionObserver`)。
 *
 * @param target 見る要素。
 * @param barBottom 留まる帯の下端の、画面の上端からの位置(px)。
 * @returns 隠れたか。測る前は false。
 */
export function useScrolledUnder(
  target: RefObject<HTMLElement | null>,
  barBottom: number,
): boolean {
  const [under, setUnder] = useState(false);
  useEffect(() => {
    const element = target.current;
    if (element === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          // 画面の下にあって見えないときは、隠れたとみなさない。
          setUnder(
            !entry.isIntersecting &&
              entry.boundingClientRect.bottom <= barBottom,
          );
        }
      },
      { rootMargin: `-${barBottom}px 0px 0px 0px` },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [target, barBottom]);
  return under;
}
