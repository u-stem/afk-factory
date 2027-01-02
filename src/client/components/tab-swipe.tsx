import {
  Activity,
  createContext,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  bodyOffset,
  completesSwipe,
  landingOf,
  neighbourOf,
  SLIDE_EASE,
  slideDuration,
  startsAtEdge,
  swipeAxis,
  TAB_GAP,
} from "@/client/lib/tab-swipe";

// 着いてから、両隣の組み立てを始めるまでと、配置の計算まで済ませるまでの待ち(ミリ秒)。着いた直後の、読む動きや次の操作を邪魔しないため。
const BUILD_AFTER_MS = 250;
const PLACE_AFTER_MS = 500;
// 移らずに戻る滑りの長さ(ミリ秒)。
const RETURN_MS = 220;

// 隣の本文の上端の位置を渡す変数。
const NEIGHBOUR_TOP = "--neighbour-top";

/** 並んだタブの本文。 */
export type TabPanels = {
  readonly count: number;
  /** 選ばれているタブの位置。 */
  readonly current: number;
  /** 本文を描く。`shown` は、選ばれて見せているか。隣に用意しているだけなら偽で、画面を流すなど、外に効くことをしてはいけない。 */
  readonly render: (index: number, shown: boolean) => ReactNode;
};

type Swipe = {
  /** 本文を横に並べた帯。指に付いて動く。 */
  readonly track: RefObject<HTMLDivElement | null>;
  readonly panels: ReadonlyMap<number, HTMLElement>;
  readonly keepPanel: (index: number, panel: HTMLElement | null) => void;
  /** まだ用意できていない隣を、その場で組み立てて見せる。 */
  readonly build: (index: number | undefined) => void;
};

const SwipeContext = createContext<Swipe | null>(null);
// その場で組み立てている隣。
const BuiltContext = createContext<number | undefined>(undefined);

/** タブの並び(`PageTabs`)と、その本文(`TabBodies`)を結ぶ。本文を横へ払うと、隣のタブへ移る。 */
export function TabSwipe({ children }: { children: ReactNode }) {
  const track = useRef<HTMLDivElement | null>(null);
  const [built, build] = useState<number | undefined>();
  const swipe = useMemo<Swipe>(() => {
    const panels = new Map<number, HTMLElement>();
    return {
      track,
      panels,
      keepPanel: (index, panel) => {
        if (panel === null) panels.delete(index);
        else panels.set(index, panel);
      },
      build,
    };
  }, []);
  return (
    <SwipeContext value={swipe}>
      <BuiltContext value={built}>{children}</BuiltContext>
    </SwipeContext>
  );
}

type Preparation = "none" | "building" | "placed";

// 両隣を、どこまで用意したか。手が空くのを待って、2段で進める。
// まず隠したまま組み立てる(`Activity`)。React が細切れに進めるので、その間の操作を待たせない。次に、配置の計算まで済ませる。
// タブを移るたびに、初めからやり直す。離れたタブは、いったん消える。開き直したタブを、いつも同じ状態から見せるため。
function usePreparation(current: number): Preparation {
  const onPhone = usePhoneWidth();
  const [reached, setReached] = useState<{
    at: number;
    step: Preparation;
  }>();
  useEffect(() => {
    if (!onPhone) return;
    const timers = [
      setTimeout(
        () => setReached({ at: current, step: "building" }),
        BUILD_AFTER_MS,
      ),
      setTimeout(
        () => setReached({ at: current, step: "placed" }),
        PLACE_AFTER_MS,
      ),
    ];
    return () => timers.forEach(clearTimeout);
  }, [current, onPhone]);
  return onPhone && reached?.at === current ? reached.step : "none";
}

// 隣の本文の置き方。見せるとき(`reveal`)は、描き直さずに、同じ値を直に書き替える。
// 隠している間は、高さを取らせない。見せている間も、画面の高さまでしか描かない。どちらも、ページを伸ばさないため。
function besideStyle(side: 1 | -1, revealed: boolean): CSSProperties {
  return {
    top: `var(${NEIGHBOUR_TOP}, 0px)`,
    transform: `translateX(calc(${side} * (100% + ${TAB_GAP}px)))`,
    overflow: "clip",
    visibility: revealed ? "visible" : "hidden",
    height: revealed ? "100svh" : "0px",
  };
}

/**
 * タブの本文。選ばれているタブだけを見せ、スマホの幅では、両隣も、見えないまま用意しておく。
 *
 * 用意しておくのは、指で払ったときに、隣が指に付いて入ってくるようにするためと、離した後の組み立てで、動きを止めないためである。
 * 隣だったものは、着いても作り直さない(`key` がタブの位置なので、同じものが残る)。
 * 隣は `inert` にして、押せず、フォーカスも読み上げも届かないようにする。
 */
export function TabBodies({ panels }: { panels: TabPanels }) {
  const swipe = use(SwipeContext);
  const built = use(BuiltContext);
  const { count, current, render } = panels;
  const preparation = usePreparation(current);
  if (swipe === null) return render(current, true);
  const indexes = Array.from({ length: count }, (_, index) => index).filter(
    (index) =>
      index === current ||
      index === built ||
      (preparation !== "none" && Math.abs(index - current) === 1),
  );
  return (
    // 動いている間、画面の外へ出た分を切る。切らないと、スマホの画面の幅が広がり、浮いた操作までずれる。
    // 切るのは画面の端で行う。本文の余白で切ると、途中で切れて見えるため。
    <div className="overflow-x-clip max-md:-mx-5 max-md:px-5">
      {/* `flow-root` は、本文の先頭の余白を、帯の中に収める。収めないと、隣だったものが着いたときに、余白の分だけ跳ねる。 */}
      <div ref={swipe.track} className="relative flow-root">
        {indexes.map((index) => {
          const shown = index === current;
          const visible = shown || index === built || preparation === "placed";
          return (
            <Activity key={index} mode={visible ? "visible" : "hidden"}>
              <div
                ref={(panel) => swipe.keepPanel(index, panel)}
                data-tab-body={shown ? "shown" : "beside"}
                inert={!shown}
                className={shown ? "flow-root" : "absolute inset-x-0 flow-root"}
                style={
                  shown
                    ? undefined
                    : besideStyle(index > current ? 1 : -1, index === built)
                }
              >
                {render(index, shown)}
              </div>
            </Activity>
          );
        })}
      </div>
    </div>
  );
}

// 本文の上か、その下の空いた所から始まったか。本文に重なる帯と、浮いた操作の上は、本文とみなさない。
function startsOnBody(event: PointerEvent, body: HTMLElement) {
  const { target } = event;
  return (
    target instanceof Node &&
    (body.contains(target) || target.contains(body)) &&
    event.clientY >= body.getBoundingClientRect().top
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

// 留まっている上の帯の下端。帯のない画面では、窓の上端。
function pinnedBottom(area: HTMLElement): number {
  return area.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
}

// 短い本文でも、先頭が上の帯のすぐ下に来る所までページを流せるよう、帯の高さを足す。
// まず長めに取り、帯の下に続く余白を測ってから、その分を引く。初めから測ると、窓の余りまで余白に数えるため。
function reachTop(track: HTMLElement, pinned: number): void {
  const full = window.innerHeight - pinned;
  track.style.minHeight = `${full}px`;
  const below =
    document.documentElement.scrollHeight -
    (track.getBoundingClientRect().bottom + window.scrollY);
  track.style.minHeight = `${Math.ceil(full - below)}px`;
}

// 着く所。`pinned` は、払い始めの、上の帯の下端。着いてから測ると、短くなったページが上へ戻されていて、ずれることがある。
type Landing = ReturnType<typeof landingOf> & { readonly pinned: number };

/** 払っている間の、タブの並びへの知らせ。 */
export type SwipeProgress = {
  /** 向かっているタブの位置。なければ undefined。 */
  readonly next: number | undefined;
  /** 画面の幅に対する、動かした割合(0 から 1)。 */
  readonly ratio: number;
  /** 指を離した後に、そこまで滑る長さ(ミリ秒)。指に付いている間は undefined。 */
  readonly slidesFor?: number | undefined;
};

/**
 * 本文を横へ払ったときに、隣のタブへ移る。
 *
 * タブの並びが、`TabSwipe` の中で呼ぶ。外で呼ぶと、何もしない。
 * 指を離すと、隣が残りを滑って着き、着いてから `go` で移る。滑っている間に、画面の組み立てで動きを止めないため。
 *
 * @param options `current` は選ばれているタブの位置、`count` はタブの数。
 *   `go` は、タブへ移る関数で、移り終えたら解決する Promise を返す。ページの位置は、ここが決めるので、動かしてはいけない。
 *   `onProgress` は、指が動くたびと、離したときに呼ぶ関数。離して戻るときは、`next` が undefined である。
 */
export function useTabSwipe(options: {
  readonly current: number;
  readonly count: number;
  readonly go: (index: number) => Promise<void>;
  readonly onProgress: (progress: SwipeProgress) => void;
}) {
  const swipe = use(SwipeContext);
  const reduced = usePrefersReducedMotion();
  const latest = useRef({ ...options, reduced });
  useLayoutEffect(() => {
    latest.current = { ...options, reduced };
  });
  // 払って移っている間の、着いた後の位置。本文が替わったときに使う。
  const landing = useRef<Landing | null>(null);
  const { current } = options;

  // 隣だった本文がふつうの並びに入るのと同じ描画で、帯のずれを外し、見えている本文が動かない所までページを流す。
  // 後から流すと、iPhone ではスクロールの位置が行き来し、画面がちらつく。
  useLayoutEffect(() => {
    const track = swipe?.track.current;
    if (swipe === null || !track) return;
    const at = landing.current;
    landing.current = null;
    for (const slide of track.getAnimations()) slide.cancel();
    track.style.removeProperty("transform");
    track.style.removeProperty(NEIGHBOUR_TOP);
    track.style.removeProperty("min-height");
    delete track.dataset["keepsScroll"];
    swipe.build(undefined);
    if (at === null || at.hidden === 0) return;
    reachTop(track, at.pinned);
    // 着いたタブへフォーカスを移すときに、隠れているタブの並びまで、引き戻させない(use-focus-on-navigation.ts)。
    track.dataset["keepsScroll"] = "true";
    window.scrollTo({ top: at.scroll, behavior: "instant" });
  }, [current, swipe]);

  useEffect(() => {
    const track = swipe?.track.current;
    // 本文が短いときの、下の空いた所でも受ける。
    const area = track?.closest("main");
    if (swipe === null || !track || !area) return;
    // 縦のスクロールと拡大はブラウザに任せ、横の動きだけを受ける。
    area.style.touchAction = "pan-y pinch-zoom";
    let start: { id: number; x: number; y: number } | undefined;
    let sideways = false;
    // 向きが決まるまでに動いた長さ。その分は本文を動かさない。決まった途端に、本文が飛んで見えるため。
    let lead = 0;
    // 離した後に滑っているか。着くまでは、次の指を受けない。
    let sliding = false;
    let trail: { x: number; t: number }[] = [];
    let offset = 0;
    let facing: number | undefined;
    let place: Landing = { pinned: 0, hidden: 0, scroll: 0 };

    const reveal = (index: number, revealed: boolean) => {
      const panel = swipe.panels.get(index);
      if (panel === undefined) return false;
      panel.style.visibility = revealed ? "visible" : "hidden";
      panel.style.height = revealed ? "100svh" : "0px";
      return true;
    };
    const face = (next: number | undefined) => {
      if (next === facing) return;
      if (facing !== undefined) reveal(facing, false);
      facing = next;
      if (next === undefined) return;
      const pinned = pinnedBottom(area);
      const { top } = track.getBoundingClientRect();
      place = {
        pinned,
        ...landingOf({ pinned, top, scrolled: window.scrollY }),
      };
      track.style.setProperty(NEIGHBOUR_TOP, `${place.hidden}px`);
      if (!reveal(next, true)) swipe.build(next);
    };
    // 帯を滑らせる。動きはブラウザの合成に任せ、画面の組み立てで止まらないようにする。終わりの位置に留める。
    const slideTo = async (to: number, ms: number) => {
      const from = offset;
      offset = to;
      sliding = true;
      const slide = track.animate(
        [from, to].map((x) => ({ transform: `translate3d(${x}px, 0, 0)` })),
        {
          duration: latest.current.reduced ? 0 : ms,
          easing: SLIDE_EASE,
          fill: "forwards",
        },
      );
      await slide.finished.catch(() => undefined);
      return slide;
    };
    const settle = async () => {
      latest.current.onProgress({
        next: undefined,
        ratio: 0,
        slidesFor: RETURN_MS,
      });
      const slide = await slideTo(0, RETURN_MS);
      slide.cancel();
      track.style.removeProperty("transform");
      face(undefined);
      swipe.build(undefined);
      sliding = false;
    };
    const arrive = async (next: number, velocity: number, side: number) => {
      const to = side * (track.clientWidth + TAB_GAP);
      const ms = slideDuration(Math.abs(to - offset), velocity);
      latest.current.onProgress({ next, ratio: 1, slidesFor: ms });
      await slideTo(to, ms);
      landing.current = place;
      await latest.current.go(next).catch(() => undefined);
      // 着けなかったとき(読めなかったとき)は、元の本文を戻す。
      if (landing.current !== null) {
        landing.current = null;
        await settle();
        return;
      }
      offset = 0;
      facing = undefined;
      sliding = false;
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      // 2本目の指(拡大)が触れたら、やめる。
      if (!event.isPrimary) {
        if (sideways) void settle();
        start = undefined;
        sideways = false;
        return;
      }
      start =
        sliding ||
        !startsOnBody(event, track) ||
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
        if (axis === "other") start = undefined;
        if (axis !== "sideways") return;
        sideways = true;
        lead = dx;
      }
      const followed = dx - lead;
      trail = [...trail.slice(-5), { x: event.clientX, t: event.timeStamp }];
      const { count, onProgress, current: at, reduced: still } = latest.current;
      const next = neighbourOf(dx, at, count);
      if (!still) face(next);
      onProgress({
        next,
        ratio:
          next === undefined
            ? 0
            : Math.min(1, Math.abs(followed) / window.innerWidth),
      });
      if (still) return;
      offset = bodyOffset(followed, next !== undefined);
      track.style.transform = `translate3d(${offset}px, 0, 0)`;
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
      const { count, current: at } = latest.current;
      const next = neighbourOf(dx, at, count);
      if (
        event.type === "pointercancel" ||
        next === undefined ||
        !completesSwipe(dx, velocity, window.innerWidth)
      ) {
        void settle();
        return;
      }
      face(next);
      void arrive(next, velocity, Math.sign(dx));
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
