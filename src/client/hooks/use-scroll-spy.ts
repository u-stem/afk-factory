import { useCallback, useEffect, useRef, useState } from "react";

import { currentHeadingId, readingLine } from "@/client/lib/scroll-spy";

// 目次から移った後、スクロールが終わるのを待つ上限(ms)。`scrollend` に対応しないブラウザで、動いている間の固定を解けなくならないため。
const SETTLE_TIMEOUT_MS = 1500;

// ページの終わりまで来たとみなす余裕(px)。小数の端数で、終わりに届かないのを防ぐ。
const END_TOLERANCE_PX = 2;

// 目次から移った後の、印の固定。
// - moving: スクロールが動いている。通り過ぎる見出しの上を、印が走らないよう、スクロールでは替えない
// - holding: 動きが終わった。移り先の見出しが、読む位置の線に届かないとき(ページの終わりの短い節)も、押した項目に印を残す。人が次にスクロールするまで続ける
type Pin = "none" | "moving" | "holding";

/**
 * 文書の中で、今読んでいる見出しを追う。目次の「現在地」の印に使う。
 *
 * ページのスクロールを見て、読む位置の線(`readingLine`)を越えた、いちばん後ろの見出しを選ぶ(`currentHeadingId`)。
 * 見出しは `id` で探す。まだ描かれていない見出しは、数えない。
 * 見出しの位置は、スクロールのたびに測る。見出しが数十個までの文書では、軽い。
 * 目次から移ったとき(`select`)は、印をすぐ移り先へ置き、人が次にスクロールするまで固定する(`Pin`)。
 *
 * @param ids 見出しの `id`。文書の順。空なら何も追わない。
 * @returns `current` は今読んでいる見出しの `id`(なければ null)。`select` は目次から移るときに呼ぶ。
 */
export function useScrollSpy(ids: readonly string[]): {
  readonly current: string | null;
  readonly select: (id: string) => void;
} {
  const [current, setCurrent] = useState<string | null>(null);
  const pin = useRef<Pin>("none");
  const settleTimer = useRef<number | undefined>(undefined);
  // スクロールが終わったときに、固定の段を進める関数。見出しを追っている間だけ持つ。
  const settle = useRef<() => void>(() => undefined);
  // 配列は描くたびに作り直されるので、中身が同じ間は、同じ鍵で扱う。
  const key = ids.join("\u0000");

  useEffect(() => {
    if (key === "") {
      setCurrent(null);
      return;
    }
    const watched = key.split("\u0000");
    let frame: number | undefined;
    const measure = () => {
      frame = undefined;
      if (pin.current !== "none") return;
      const positions = watched.flatMap((id) => {
        const element = document.getElementById(id);
        return element === null
          ? []
          : [{ id, top: element.getBoundingClientRect().top }];
      });
      const root = document.documentElement;
      // ページが画面に収まるときは、最初から終わりにいるので、終わりとはみなさない。
      const scrollable = root.scrollHeight > window.innerHeight;
      const atEnd =
        scrollable &&
        window.scrollY + window.innerHeight >=
          root.scrollHeight - END_TOLERANCE_PX;
      setCurrent(
        currentHeadingId(positions, readingLine(window.innerHeight), atEnd),
      );
    };
    const schedule = () => {
      frame ??= requestAnimationFrame(measure);
    };
    const onScroll = () => {
      // 固定が「動いている」間のスクロールは、目次から移った動きである。動きが終わった後のスクロールは、人のものである。
      if (pin.current === "holding") pin.current = "none";
      schedule();
    };
    const stopMoving = () => {
      window.clearTimeout(settleTimer.current);
      if (pin.current === "moving") pin.current = "holding";
    };
    settle.current = stopMoving;
    schedule();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("scrollend", stopMoving);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scrollend", stopMoving);
      window.clearTimeout(settleTimer.current);
      pin.current = "none";
      settle.current = () => undefined;
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [key]);

  const select = useCallback((id: string) => {
    setCurrent(id);
    pin.current = "moving";
    window.clearTimeout(settleTimer.current);
    // スクロールが起きなかったとき(すでにそこにいる、など)や、`scrollend` がないブラウザでも、動いている間の固定を解く。
    settleTimer.current = window.setTimeout(
      () => settle.current(),
      SETTLE_TIMEOUT_MS,
    );
  }, []);

  return { current, select };
}
