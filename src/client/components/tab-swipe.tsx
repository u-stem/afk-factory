import { animate, m, type MotionValue, useMotionValue } from "motion/react";
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { EASE_OUT } from "@/client/lib/motion";
import {
  bodyOffset,
  completesSwipe,
  neighbourOf,
  startsAtEdge,
  swipeAxis,
} from "@/client/lib/tab-swipe";

// 離した後に、本文が残りを滑って消える動きと、着いたタブの本文が入る動きと、移らずに戻る動き。
const LEAVE = { duration: 0.14, ease: EASE_OUT } as const;
const ENTER = { duration: 0.32, ease: EASE_OUT } as const;
const RETURN = { type: "spring", stiffness: 420, damping: 38 } as const;
// 消えるときと入るときに、横へ動く長さ。
const LEAVE_BY = 72;
const ENTER_FROM = 56;

type Swipe = {
  readonly body: HTMLElement | null;
  readonly setBody: (body: HTMLElement | null) => void;
  readonly x: MotionValue<number>;
  readonly opacity: MotionValue<number>;
};

const SwipeContext = createContext<Swipe | null>(null);

/** タブの並び(`PageTabs`)と、その本文(`TabBody`)を結ぶ。本文を横へ払うと、隣のタブへ移る。 */
export function TabSwipe({ children }: { children: ReactNode }) {
  const [body, setBody] = useState<HTMLElement | null>(null);
  const x = useMotionValue(0);
  const opacity = useMotionValue(1);
  const swipe = useMemo(
    () => ({ body, setBody, x, opacity }),
    [body, x, opacity],
  );
  return <SwipeContext value={swipe}>{children}</SwipeContext>;
}

/** 選ばれているタブの本文。 */
export function TabBody({ children }: { children: ReactNode }) {
  const swipe = use(SwipeContext);
  if (swipe === null) return children;
  return (
    // 動いている間、画面の外へ出た分を切る。切らないと、スマホの画面の幅が広がり、浮いた操作までずれる。
    // 切るのは画面の端で行う。本文の余白で切ると、途中で切れて見えるため。
    <div className="overflow-x-clip max-md:-mx-5 max-md:px-5">
      <m.div ref={swipe.setBody} style={{ x: swipe.x, opacity: swipe.opacity }}>
        {children}
      </m.div>
    </div>
  );
}

// 横へ流せるもの(表、図、コード)の中か。その中の横の動きは、流すためのものである。
function scrollsSideways(target: EventTarget | null, body: HTMLElement) {
  let element = target instanceof Element ? target : null;
  while (element !== null && element !== body) {
    if (
      element.scrollWidth > element.clientWidth + 1 &&
      /auto|scroll/.test(getComputedStyle(element).overflowX)
    ) {
      return true;
    }
    element = element.parentElement;
  }
  return false;
}

/**
 * 本文を横へ払ったときに、隣のタブへ移る。
 *
 * @param options.current 選ばれているタブの位置。
 * @param options.count タブの数。
 * @param options.go タブへ移る関数。移り終えたら解決する。
 * @param options.onProgress 指が動くたびに呼ぶ。`next` は向かっているタブ、`ratio` は画面の幅に対する、動かした割合。離したら `undefined`。
 */
export function useTabSwipe(options: {
  readonly current: number;
  readonly count: number;
  readonly go: (index: number) => Promise<void>;
  readonly onProgress: (next: number | undefined, ratio: number) => void;
}) {
  const swipe = use(SwipeContext);
  const reduced = usePrefersReducedMotion();
  const latest = useRef({ ...options, reduced });
  useLayoutEffect(() => {
    latest.current = { ...options, reduced };
  });
  // 払って移っている向き。着いた本文を、反対の側から入れるために覚える。
  const leaving = useRef(0);
  const { current } = options;

  useLayoutEffect(() => {
    if (swipe === null || leaving.current === 0) return;
    const side = leaving.current;
    leaving.current = 0;
    swipe.x.stop();
    swipe.opacity.stop();
    swipe.x.set(latest.current.reduced ? 0 : side * ENTER_FROM);
    swipe.opacity.set(latest.current.reduced ? 1 : 0);
    if (latest.current.reduced) return;
    void animate(swipe.x, 0, ENTER);
    void animate(swipe.opacity, 1, ENTER);
  }, [current, swipe]);

  useEffect(() => {
    const body = swipe?.body;
    // 本文が短いときの、下の空いた所でも受ける。
    const area = body?.closest("main");
    if (swipe === null || !body || !area) return;
    const { x, opacity } = swipe;
    // 縦のスクロールと拡大はブラウザに任せ、横の動きだけを受ける。
    area.style.touchAction = "pan-y pinch-zoom";
    let start: { id: number; x: number; y: number } | undefined;
    let sideways = false;
    let trail: { x: number; t: number }[] = [];

    const settle = () => {
      latest.current.onProgress(undefined, 0);
      void animate(x, 0, RETURN);
      void animate(opacity, 1, RETURN);
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      // 2本目の指(拡大)が触れたら、やめる。
      if (!event.isPrimary) {
        if (sideways) settle();
        start = undefined;
        sideways = false;
        return;
      }
      start =
        leaving.current !== 0 ||
        event.clientY < body.getBoundingClientRect().top ||
        startsAtEdge(event.clientX, window.innerWidth) ||
        scrollsSideways(event.target, area)
          ? undefined
          : { id: event.pointerId, x: event.clientX, y: event.clientY };
      sideways = false;
      trail = [];
    };
    const move = (event: PointerEvent) => {
      if (start === undefined || event.pointerId !== start.id) return;
      const dx = event.clientX - start.x;
      if (!sideways) {
        const axis = swipeAxis(dx, event.clientY - start.y);
        if (axis === "undecided") return;
        if (axis === "other") {
          start = undefined;
          return;
        }
        sideways = true;
      }
      trail = [...trail.slice(-5), { x: event.clientX, t: event.timeStamp }];
      const { count, onProgress, current: at } = latest.current;
      const next = neighbourOf(dx, at, count);
      const ratio = Math.min(1, Math.abs(dx) / window.innerWidth);
      onProgress(next, next === undefined ? 0 : ratio);
      if (latest.current.reduced) return;
      x.set(bodyOffset(dx, next !== undefined));
      opacity.set(next === undefined ? 1 : 1 - ratio * 0.9);
    };
    const up = (event: PointerEvent) => {
      if (start === undefined || event.pointerId !== start.id) return;
      const dx = event.clientX - start.x;
      const wasSideways = sideways;
      start = undefined;
      sideways = false;
      if (!wasSideways) return;
      const first = trail[0];
      const velocity =
        first === undefined || event.timeStamp <= first.t
          ? 0
          : (event.clientX - first.x) / (event.timeStamp - first.t);
      const { count, current: at, go } = latest.current;
      const next = neighbourOf(dx, at, count);
      if (
        event.type === "pointercancel" ||
        next === undefined ||
        !completesSwipe(dx, velocity, window.innerWidth)
      ) {
        settle();
        return;
      }
      leaving.current = dx < 0 ? 1 : -1;
      if (!latest.current.reduced) {
        void animate(x, x.get() + Math.sign(dx) * LEAVE_BY, LEAVE);
        void animate(opacity, 0, LEAVE);
      }
      void go(next).finally(() => {
        // 着けなかったとき(読めなかったとき)は、元の本文を戻す。
        if (leaving.current === 0) return;
        leaving.current = 0;
        settle();
      });
    };
    const listening = new AbortController();
    const { signal } = listening;
    area.addEventListener("pointerdown", down, { signal });
    area.addEventListener("pointermove", move, { signal });
    area.addEventListener("pointerup", up, { signal });
    area.addEventListener("pointercancel", up, { signal });
    return () => {
      listening.abort();
      area.style.removeProperty("touch-action");
    };
  }, [swipe]);
}
