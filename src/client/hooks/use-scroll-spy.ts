import { useCallback, useEffect, useRef, useState } from "react";

import {
  followsViewport,
  isScrollbarPress,
  isScrollKey,
  nextPin,
  type Pin,
  type PinEvent,
} from "@/client/lib/scroll-pin";
import { currentHeadingId, readingLine } from "@/client/lib/scroll-spy";

// 目次から移った後、スクロールが終わるのを待つ上限(ms)。`scrollend` に対応しないブラウザで、動いている間の固定を解けなくならないため。
const SETTLE_TIMEOUT_MS = 1500;

// ページの終わりまで来たとみなす余裕(px)。小数の端数で、終わりに届かないのを防ぐ。
const END_TOLERANCE_PX = 2;

// 文字を入力する要素か。その中では、スクロールの鍵は、カーソルや文字を動かす。
function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement)
  );
}

/**
 * 文書の中で、今読んでいる見出しを追う。目次の「現在地」の印に使う。
 *
 * ページのスクロールを見て、読む位置の線(`readingLine`)を越えた、いちばん後ろの見出しを選ぶ(`currentHeadingId`)。
 * 見出しは `id` で探す。まだ描かれていない見出しは、数えない。
 * 見出しの位置は、スクロールのたびに測る。見出しが数十個までの文書では、軽い。
 * 目次から移ったとき(`select`)は、印をすぐ移り先へ置き、固定する(`Pin`)。
 * 固定は、動きが終わった後の最初のスクロールで解ける。動きの途中でも、人がホイール、画面への接触、スクロールの鍵、スクロールバーの押下で割り込めば、すぐ解ける。
 *
 * 状態(`current`)は、このフックを呼んだ部品だけを描き直す。スクロールのたびに変わるので、重い部品の上では呼ばない。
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
  // 固定の段を進める関数。見出しを追っている間だけ持つ。
  const dispatch = useRef<(event: PinEvent) => void>(() => undefined);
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
      if (!followsViewport(pin.current)) return;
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
    const send = (event: PinEvent) => {
      if (event === "scrollend" || event === "timeout") {
        window.clearTimeout(settleTimer.current);
      }
      pin.current = nextPin(pin.current, event);
    };
    dispatch.current = send;
    const onScroll = () => {
      send("scroll");
      schedule();
    };
    const onScrollEnd = () => send("scrollend");
    const onUserInput = () => send("user-input");
    const onKeyDown = (event: KeyboardEvent) => {
      if (isScrollKey(event.key, isEditable(event.target))) onUserInput();
    };
    const onPointerDown = (event: PointerEvent) => {
      const root = document.documentElement;
      if (
        isScrollbarPress(
          { x: event.clientX, y: event.clientY },
          { width: root.clientWidth, height: root.clientHeight },
        )
      ) {
        onUserInput();
      }
    };
    schedule();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("scrollend", onScrollEnd);
    // 人の操作。滑らかに動いている間に起きたら、固定を解く。
    window.addEventListener("wheel", onUserInput, { passive: true });
    window.addEventListener("touchstart", onUserInput, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scrollend", onScrollEnd);
      window.removeEventListener("wheel", onUserInput);
      window.removeEventListener("touchstart", onUserInput);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
      window.clearTimeout(settleTimer.current);
      pin.current = "none";
      dispatch.current = () => undefined;
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [key]);

  const select = useCallback((id: string) => {
    setCurrent(id);
    pin.current = nextPin(pin.current, "jump");
    window.clearTimeout(settleTimer.current);
    // スクロールが起きなかったとき(すでにそこにいる、など)や、`scrollend` がないブラウザでも、動いている間の固定を解く。
    settleTimer.current = window.setTimeout(
      () => dispatch.current("timeout"),
      SETTLE_TIMEOUT_MS,
    );
  }, []);

  return { current, select };
}
