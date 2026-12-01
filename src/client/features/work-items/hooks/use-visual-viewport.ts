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
 * @returns 高さと、ページの上端からの位置。単位は CSS ピクセル。取れない環境では undefined。
 */
export function useVisualViewport(): Viewport | undefined {
  const [viewport, setViewport] = useState(readViewport);

  useEffect(() => {
    const target = window.visualViewport;
    if (target === null) return;
    const update = () => setViewport(readViewport());
    target.addEventListener("resize", update);
    target.addEventListener("scroll", update);
    return () => {
      target.removeEventListener("resize", update);
      target.removeEventListener("scroll", update);
    };
  }, []);

  return viewport;
}
