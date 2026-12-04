import { type RefObject, useLayoutEffect, useState } from "react";

/**
 * 中身の幅が、置き場の幅に収まるかを返す。幅で形を切り替える部品(段階の並び)が使う。
 *
 * 最初の描画の後、画面に出る前に測る。収まらない形で一瞬出て、切り替わるちらつきを防ぐため。
 * その後は、置き場と中身の大きさが変わるたびに測り直す(`ResizeObserver`)。
 * 中身は、置き場の幅に縛られないよう、`absolute` と `w-max` で置いた写しにする。
 *
 * @param container 置き場の要素。
 * @param content 収まるかを調べる中身の要素。
 * @returns 収まるか。測る前は true。
 */
export function useFitsWidth(
  container: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
): boolean {
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const box = container.current;
    const inner = content.current;
    if (box === null || inner === null) return;
    const measure = () => setFits(inner.offsetWidth <= box.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [container, content]);
  return fits;
}
