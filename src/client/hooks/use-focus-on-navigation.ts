import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import {
  ANY_ARRIVAL,
  decideArrivalFocus,
  wentBack,
} from "@/client/lib/arrival-focus";
import {
  findMainHeading,
  focusMainHeading,
  MAIN_CONTENT_ID,
} from "@/client/lib/main-content";
import { openedIfLeft } from "@/client/lib/navigation-start";
import { whenShownToScreenReaders } from "@/client/lib/screen-reader-wait";

/**
 * 解決済みのパスが変わったとき、移った先の画面へフォーカスを移す。画面を移ったことを、読み上げソフトに伝えるために使う。
 *
 * 移す先は、本文の中で `data-arrival-focus` を付けた要素から選ぶ(決め方は `decideArrivalFocus`)。
 * 例: 一覧の行のリンクは、その行の詳細から戻ったときにフォーカスを受ける。
 * `data-return-focus` は、同じ値を書く印で、履歴を戻って着いたときだけ受ける(`wentBack`)。
 * 互いにリンクする画面(サブタスクと親など)で使う。リンクで進んだときにも受けると、着いた画面の途中へ飛んでしまうため。
 * 受ける要素がなければ、見出しへ移す。
 * 画面を移った後のフォーカスは、ここだけで決める。このエフェクトは移った先の画面のエフェクトより後に動くので、
 * 画面が自分でフォーカスを移しても上書きしてしまうため。画面は印を付けるだけにする。
 * 例外は、パスが変わらない移動と、直接開いたとき。ここは動かないので、指す行のある画面が自分で移す(use-scheduled-check-arrival.ts)。
 *
 * 移す先が読み上げから外れている間(閉じる動きの途中のダイアログが、外側に `aria-hidden` を付けている間)は、
 * 外れ終わるまで待ってから移す。外れている要素へ移しても、読み上げられないため。
 * 待つ間にフォーカスが動いたときと、待ちすぎたときは移さない。
 *
 * 最初の描画と、直接開いたときの最初の読み込みでは動かさない。404 の画面は子のマッチを持たず `onRendered` が起きないので、
 * 解決済みのパスを見ている。
 * 直接開いた画面を、解決済みになる前に離れたときは、開いた画面から移ったとみなす(`openedIfLeft`)。
 *
 * @param pathname 解決済みのパス。まだ解決していなければ undefined。
 * @param historyIndex 解決済みの画面の、履歴の中の位置。まだ解決していなければ undefined。
 */
export function useFocusOnNavigation(
  pathname: string | undefined,
  historyIndex: number | undefined,
) {
  const router = useRouter();
  const opened = useRef(router.latestLocation);
  const previous = useRef<{ pathname: string; historyIndex: number }>(
    undefined,
  );

  useEffect(() => {
    if (pathname === undefined || historyIndex === undefined) return;
    const left = openedIfLeft(opened.current, historyIndex);
    const before =
      previous.current ??
      (left && {
        pathname: left.pathname,
        historyIndex: left.state.__TSR_index,
      });
    // パスが変わらない移動(問い合わせだけの変化)でも、位置は覚え直す。次に移るときに、戻ったかを見分けるため。
    previous.current = { pathname, historyIndex };
    const marks = wentBack(before?.historyIndex, historyIndex)
      ? "[data-arrival-focus], [data-return-focus]"
      : "[data-arrival-focus]";
    const marked = Array.from(
      document.querySelectorAll<HTMLElement>(
        `#${MAIN_CONTENT_ID} :is(${marks})`,
      ),
    );
    const focus = decideArrivalFocus(
      before?.pathname,
      pathname,
      // セレクターで印のある要素だけを選ぶので、値は必ずある(値なしの印は空の文字列として読まれる)。
      marked.map(
        ({ dataset }) =>
          dataset.arrivalFocus ?? dataset.returnFocus ?? ANY_ARRIVAL,
      ),
    );
    if (focus.kind === "keep") return;
    const target =
      focus.kind === "marked" ? marked[focus.index] : findMainHeading();
    if (target === undefined || target === null) return;
    // 受ける要素が画面の外にあれば、見える位置までスクロールする。スクロールの位置は、先にルーターが戻している。
    // 移った先が自分で位置を決める画面(`data-keeps-scroll` が true)では、スクロールしない。決めた位置から引き戻してしまうため。
    // 戻って着いたリンクだけは、その画面でもスクロールする。人が離れたのは、そのリンクの位置からであるため。
    const preventScroll =
      target.dataset.returnFocus === undefined &&
      document.querySelector(
        `#${MAIN_CONTENT_ID} [data-keeps-scroll="true"]`,
      ) !== null;
    const move =
      focus.kind === "marked"
        ? () => target.focus({ preventScroll })
        : focusMainHeading;
    return whenShownToScreenReaders(target, move);
  }, [pathname, historyIndex]);
}
