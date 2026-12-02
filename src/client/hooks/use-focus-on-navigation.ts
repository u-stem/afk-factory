import { useEffect, useRef } from "react";

import { ANY_ARRIVAL, decideArrivalFocus } from "@/client/lib/arrival-focus";
import {
  findMainHeading,
  focusMainHeading,
  MAIN_CONTENT_ID,
} from "@/client/lib/main-content";

/**
 * 解決済みのパスが変わったとき、移った先の画面へフォーカスを移す。画面を移ったことを、読み上げソフトに伝えるために使う。
 *
 * 移す先は、本文の中で `data-arrival-focus` を付けた要素から選ぶ(決め方は `decideArrivalFocus`)。
 * 例: 一覧の行のリンクは、その行の詳細から戻ったときにフォーカスを受ける。
 * 受ける要素がなければ、見出しへ移す。
 * 画面を移った後のフォーカスは、ここだけで決める。このエフェクトは移った先の画面のエフェクトより後に動くので、
 * 画面が自分でフォーカスを移しても上書きしてしまうため。画面は印を付けるだけにする。
 *
 * 移す先が読み上げから外れている間(閉じる動きの途中のダイアログや引き出しが、外側に `aria-hidden` を付けている間)は、
 * 外れ終わるまで待ってから移す。外れている要素へ移しても、読み上げられないため。
 *
 * 最初の描画と、直接開いたときの最初の読み込みでは動かさない。404 の画面は子のマッチを持たず `onRendered` が起きないので、
 * 解決済みのパスを見ている。
 *
 * @param pathname 解決済みのパス。まだ解決していなければ undefined。
 */
export function useFocusOnNavigation(pathname: string | undefined) {
  const previous = useRef(pathname);

  useEffect(() => {
    const before = previous.current;
    previous.current = pathname;
    const marked = Array.from(
      document.querySelectorAll<HTMLElement>(
        `#${MAIN_CONTENT_ID} [data-arrival-focus]`,
      ),
    );
    const focus = decideArrivalFocus(
      before,
      pathname,
      // セレクターで印のある要素だけを選ぶので、値は必ずある(値なしの印は空の文字列として読まれる)。
      marked.map((element) => element.dataset.arrivalFocus ?? ANY_ARRIVAL),
    );
    if (focus.kind === "keep") return;
    const target =
      focus.kind === "marked" ? marked[focus.index] : findMainHeading();
    if (target === undefined || target === null) return;
    // 受ける要素が画面の外にあれば、見える位置までスクロールする。スクロールの位置は、先にルーターが戻している。
    const move =
      focus.kind === "marked" ? () => target.focus() : focusMainHeading;
    return whenShownToScreenReaders(target, move);
  }, [pathname]);
}

/**
 * `element` が読み上げから外れていなければ、すぐに `callback` を呼ぶ。外れていれば、外れ終わったときに一度だけ呼ぶ。
 *
 * Radix のダイアログと引き出しは、開いている間、自分の外側に `aria-hidden` を付け、閉じる動きが終わってから外す。
 * 付ける先は、本文そのものとは限らない(読み上げの領域 `aria-live` を含む要素には付けず、その子に付ける)。
 * そこで、`element` を覆う `aria-hidden` の祖先を見張る。外れた後に別の祖先がまだ覆っていれば、そちらを見張る。
 * 返す関数を呼ぶと見張りをやめ、その後は `callback` を呼ばない。
 */
function whenShownToScreenReaders(
  element: HTMLElement,
  callback: () => void,
): () => void {
  const observer = new MutationObserver(() => watch());
  const watch = () => {
    observer.disconnect();
    const hidden = element.closest('[aria-hidden="true"]');
    if (hidden === null) {
      callback();
      return;
    }
    observer.observe(hidden, {
      attributes: true,
      attributeFilter: ["aria-hidden"],
    });
  };
  watch();
  return () => observer.disconnect();
}
