import { useEffect, useRef } from "react";

import { ANY_ARRIVAL, decideArrivalFocus } from "@/client/lib/arrival-focus";

/** 本文の領域の id。スキップリンクの移動先と、見出しと印(`data-arrival-focus`)を探す範囲に使う。 */
export const MAIN_CONTENT_ID = "main-content";

/**
 * 本文の見出し(h1)にフォーカスを移す。画面を移ったことを、読み上げソフトに伝えるために使う。
 *
 * スクロール位置は動かさない。
 */
export function focusMainHeading() {
  document
    .querySelector<HTMLElement>(`#${MAIN_CONTENT_ID} h1`)
    ?.focus({ preventScroll: true });
}

/**
 * 解決済みのパスが変わったとき、移った先の画面へフォーカスを移す。画面を移ったことを、読み上げソフトに伝えるために使う。
 *
 * 移す先は、本文の中で `data-arrival-focus` を付けた要素から選ぶ(決め方は `decideArrivalFocus`)。
 * 例: 一覧の行のリンクは、その行の詳細から戻ったときにフォーカスを受ける。
 * 受ける要素がなければ、見出しへ移す。
 * 画面を移った後のフォーカスは、ここだけで決める。このエフェクトは移った先の画面のエフェクトより後に動くので、
 * 画面が自分でフォーカスを移しても上書きしてしまうため。画面は印を付けるだけにする。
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
    if (focus.kind === "heading") {
      focusMainHeading();
      return;
    }
    // 受ける要素が画面の外にあれば、見える位置までスクロールする。スクロールの位置は、先にルーターが戻している。
    if (focus.kind === "marked") marked[focus.index]?.focus();
  }, [pathname]);
}
