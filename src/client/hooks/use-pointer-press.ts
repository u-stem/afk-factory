import { type PointerEvent, useEffect, useState } from "react";

/**
 * 本物のポインターで押している間だけ true になる状態と、押し始めを受ける関数を返す。
 *
 * `whileTap` は、キーボードの Enter を合成した pointerdown に置き換える。
 * Radix のメニューの引き金は、それをポインターの操作と読み、最初の項目へフォーカスを移さない。
 * そのため、`whileTap` を付けずに、同じ縮みを `animate` で付けるときに使う。
 *
 * @param reduce 動きを減らす設定か。true のときは押しても `pressed` を立てない。
 * @returns `pressed` は、押している間の真偽値。`onPointerDown` は、引き金の要素に渡す。
 */
export function usePointerPress(reduce: boolean): {
  pressed: boolean;
  onPointerDown: (event: PointerEvent) => void;
} {
  const [pressed, setPressed] = useState(false);

  // 離すのは、要素の外でも起こりうるので、window で受ける。
  useEffect(() => {
    if (!pressed) {
      return;
    }
    const release = () => setPressed(false);
    // 途中の処理が伝播を止めても、離したことを取りこぼさないように、捕捉の段で受ける。
    const options = { capture: true };
    window.addEventListener("pointerup", release, { ...options, once: true });
    window.addEventListener("pointercancel", release, {
      ...options,
      once: true,
    });
    return () => {
      window.removeEventListener("pointerup", release, options);
      window.removeEventListener("pointercancel", release, options);
    };
  }, [pressed]);

  function onPointerDown(event: PointerEvent) {
    // macOS の Ctrl + クリックはコンテキストメニューを開き、pointerup が届かないことがある。
    if (reduce || !event.isTrusted || event.button !== 0 || event.ctrlKey) {
      return;
    }
    setPressed(true);
  }

  return { pressed, onPointerDown };
}
