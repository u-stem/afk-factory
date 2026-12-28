import { useEffect, useState } from "react";

type Viewport = { readonly height: number; readonly top: number };

function readViewport(): Viewport | undefined {
  const viewport = window.visualViewport;
  if (viewport === null) return undefined;
  return { height: viewport.height, top: viewport.offsetTop };
}

/**
 * 見えている範囲(visual viewport)の高さと位置を返す。
 *
 * スマホでキーボードが開くと、見えている範囲だけが縮む。
 * 画面いっぱいのダイアログをこの範囲に合わせ、下端のボタンをキーボードに隠れないようにするために使う。
 *
 * @param enabled 範囲の変化を読むか。ダイアログが開いている間だけ true にし、閉じている間はリスナーを付けない。
 * @returns 高さと、レイアウトの範囲の上端から、見えている範囲の上端までの位置。単位は CSS ピクセル。取れない環境では undefined。
 */
export function useVisualViewport(enabled: boolean): Viewport | undefined {
  const [viewport, setViewport] = useState(readViewport);

  useEffect(() => {
    const target = window.visualViewport;
    if (!enabled || target === null) return;
    // 読んでいなかった間の変化を、読み始めるときに取り込む。
    setViewport(readViewport());
    const update = () => setViewport(readViewport());
    target.addEventListener("resize", update);
    target.addEventListener("scroll", update);
    return () => {
      target.removeEventListener("resize", update);
      target.removeEventListener("scroll", update);
    };
  }, [enabled]);

  return viewport;
}

/**
 * 見えている範囲の下で、スマホのキーボードが占める高さを、CSS の変数 `--keyboard` にする。
 *
 * @param viewport 見えている範囲(`useVisualViewport`)。取れない環境では undefined で、キーボードはないものとする。
 * @returns 要素の `style` に渡す値。
 */
export function keyboardStyle(
  viewport: Viewport | undefined,
): Record<`--${string}`, string> {
  const covered =
    viewport === undefined
      ? 0
      : window.innerHeight - viewport.height - viewport.top;
  return { "--keyboard": `${Math.max(0, covered)}px` };
}

/**
 * 見えている範囲の高さと位置を、CSS の変数 `--viewport-height` と `--viewport-top` にする。`--keyboard` も添える。
 *
 * @param viewport 見えている範囲(`useVisualViewport`)。取れない環境では undefined で、CSS の既定の値(画面のすべて)に任せる。
 * @returns 要素の `style` に渡す値。
 */
export function visibleRangeStyle(
  viewport: Viewport | undefined,
): Record<`--${string}`, string> {
  if (viewport === undefined) return {};
  return {
    "--viewport-height": `${viewport.height}px`,
    "--viewport-top": `${viewport.top}px`,
    ...keyboardStyle(viewport),
  };
}
