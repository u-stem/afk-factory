import { useEffect, useRef } from "react";

/** 本文の領域の id。スキップリンクの移動先と、見出しを探す範囲に使う。 */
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
 * 解決済みのパスが変わったとき、本文の見出しへフォーカスを移す。
 *
 * 最初の描画と、直接開いたときの最初の読み込みでは動かさない。404 の画面は子のマッチを持たず `onRendered` が起きないので、
 * 解決済みのパスを見ている。
 *
 * @param pathname 解決済みのパス。まだ解決していなければ undefined。
 */
export function useFocusHeadingOnNavigation(pathname: string | undefined) {
  const previous = useRef(pathname);

  useEffect(() => {
    if (previous.current === pathname) return;
    const before = previous.current;
    previous.current = pathname;
    // 直接開いたときは、最初の読み込みが終わるまでパスが undefined で、そのあと解決する。これは移動ではない。
    if (before === undefined) return;
    focusMainHeading();
  }, [pathname]);
}
