import { type ParsedLocation, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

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
import { subscribeNavigationStart } from "@/client/lib/navigation-start";
import { whenShownToScreenReaders } from "@/client/lib/screen-reader-wait";

/**
 * 別の画面へ移り終えたとき、移った先の画面へフォーカスを移す。画面を移ったことを、読み上げソフトに伝えるために使う。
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
 * 着いたことは、どの画面でも起きる `onResolved` で知る。何も変わらない読み直しでも起きるので、画面を移ったときだけ描き直す。
 * どこから移ったかは、ルーターが着いたと記録した位置では決めず、移り始めに出ていた画面で決める(`subscribeNavigationStart`)。
 * 記録される前に次へ移ると、その画面は、記録に一度も残らないため。
 */
export function useFocusOnNavigation() {
  const router = useRouter();
  const [moved, setMoved] = useState<{
    readonly from: ParsedLocation;
    readonly to: ParsedLocation;
  }>();

  useEffect(() => {
    let left: ParsedLocation | undefined;
    const stopWatchingStart = subscribeNavigationStart(
      router,
      ({ fromLocation, pathChanged }) => {
        if (pathChanged) left = fromLocation;
      },
    );
    const stopWatchingArrival = router.subscribe(
      "onResolved",
      ({ toLocation }) => {
        if (left === undefined) return;
        setMoved({ from: left, to: toLocation });
        left = undefined;
      },
    );
    return () => {
      stopWatchingStart();
      stopWatchingArrival();
    };
  }, [router]);

  useEffect(() => {
    if (moved === undefined) return;
    const { from, to } = moved;
    const marks = wentBack(from.state.__TSR_index, to.state.__TSR_index)
      ? "[data-arrival-focus], [data-return-focus]"
      : "[data-arrival-focus]";
    const marked = Array.from(
      document.querySelectorAll<HTMLElement>(
        `#${MAIN_CONTENT_ID} :is(${marks})`,
      ),
    );
    const focus = decideArrivalFocus(
      from.pathname,
      to.pathname,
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
  }, [moved]);
}
