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
import { afterPaint } from "@/client/lib/after-paint";
import { noteOwnScroll } from "@/client/lib/own-scroll";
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
// ページの位置を変えてから、本文を入れ替えるまでの待ち(ミリ秒)。
const SCROLL_SETTLES_MS = 100;
// ページの位置を変えるときに、見えているものを窓に固定しておく長さ(ミリ秒)。本文が替わって、描き終わるまで続ける。
const HOLD_MS = 400;
// 隠れていたタブの並びを現す長さ(ミリ秒)。
const ROW_FADE_MS = 200;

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

// 隣の本文の置き方のうち、隠すか見せるかで変わるもの。`side` は、選ばれているタブの後なら正、前なら負である。
// 隠している間は、高さを取らせない。見せている間も、画面の高さまでしか描かない。どちらも、ページを伸ばさないため。
// 隠している間は、横にもずらさない。ずらしておくと、押して移ったときに、中の印(`layoutId`)が、ずれた所から滑ってくるため。
function revealStyle(
  side: number,
  revealed: boolean,
): { transform: string; visibility: "visible" | "hidden"; height: string } {
  return revealed
    ? {
        transform: `translateX(calc(${Math.sign(side)} * (100% + ${TAB_GAP}px)))`,
        visibility: "visible",
        height: "100svh",
      }
    : { transform: "none", visibility: "hidden", height: "0px" };
}

function besideStyle(side: number, revealed: boolean): CSSProperties {
  return {
    top: `var(${NEIGHBOUR_TOP}, 0px)`,
    overflow: "clip",
    ...revealStyle(side, revealed),
  };
}

const TabShownContext = createContext(true);

/**
 * タブの本文の中で、そのタブが選ばれて見せているかを返す。隣に用意しているだけなら偽で、画面の下に操作を浮かせるなど、外に効くことをしてはいけない。
 *
 * `TabPanels` の `render` が受け取る `shown` と同じ値である。深い所の部品が使う。
 *
 * @returns 見せているか。タブの本文の外では真。
 */
export function useTabShown(): boolean {
  return use(TabShownContext);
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
                    : besideStyle(index - current, index === built)
                }
              >
                <TabShownContext value={shown}>
                  {render(index, shown)}
                </TabShownContext>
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

type Box = Pick<DOMRect, "top" | "left" | "width">;

function fixToWindow(element: HTMLElement, { top, left, width }: Box): void {
  Object.assign(element.style, {
    position: "fixed",
    top: `${top}px`,
    left: `${left}px`,
    width: `${width}px`,
  });
}

// 留まっている上の帯を、窓に固定する。戻り値を呼ぶと、元の留まり方に戻す。
// 帯が並びから抜けた分の高さは、本文の領域の余白で埋める。埋めないと、ページの位置がずれる。
function fixHeader(area: HTMLElement): () => void {
  const header = area.querySelector("header");
  if (header === null || getComputedStyle(header).position !== "sticky") {
    return () => undefined;
  }
  const at = header.getBoundingClientRect();
  const padding = Number.parseFloat(getComputedStyle(area).paddingTop);
  area.style.paddingTop = `${padding + at.height}px`;
  fixToWindow(header, at);
  return () => {
    for (const name of ["position", "top", "left", "width"]) {
      header.style.removeProperty(name);
    }
    area.style.removeProperty("padding-top");
  };
}

// 隣の本文の写しを、今見えている所に重ねて、窓に固定する。戻り値を呼ぶと、外す。
// 写しは見た目だけで、操作も読み上げも届かない。選択の部品が持つ本物の入力欄(`radio`)は外す。同じ名前の欄が2つになると、元の選択が外れるため。
// 枠(`iframe`)か録画が見えているときは、重ねない。写しの中では読み直しになり、かえって白く光るため。
// 幅で見た目を変える入れ物(`@container`)の中には置かない。Safari では、その入れ物が、窓の代わりに固定の基準になるため。代わりに、写しを同じ幅の入れ物で包む。
function coverWith(panel: HTMLElement, area: HTMLElement): () => void {
  const at = panel.getBoundingClientRect();
  const copy = panel.cloneNode(true);
  const reloads = [...panel.querySelectorAll("iframe, video")].some(
    (media) => media.getBoundingClientRect().top < window.innerHeight,
  );
  if (reloads || !(copy instanceof HTMLElement)) return () => undefined;
  delete copy.dataset["tabBody"];
  copy.removeAttribute("style");
  copy.className = "flow-root";
  for (const radio of copy.querySelectorAll('input[type="radio"]')) {
    radio.remove();
  }
  const cover = document.createElement("div");
  cover.inert = true;
  cover.dataset["tabCover"] = "";
  cover.className =
    "@container pointer-events-none z-10 overflow-clip bg-background";
  fixToWindow(cover, at);
  cover.style.height = `${window.innerHeight - at.top}px`;
  cover.append(copy);
  area.append(cover);
  return () => cover.remove();
}

// 着いた本文が短くても、本文の上端が `top` に来る位置からページが戻されないよう、帯の高さを足す。
// まず長めに取り、帯の下に続く余白を測ってから、その分を引く。初めから測ると、窓の余りまで余白に数えるため。
// 前の高さは、外さずに置き替える。外してから窓の高さを読むと、携帯の Chrome は、その場で短くなったページを計算し、位置を一番上へ戻す。
function holdPlace(track: HTMLElement, top: number): void {
  const full = window.innerHeight - top;
  track.style.minHeight = `${full}px`;
  const below =
    document.documentElement.scrollHeight -
    (track.getBoundingClientRect().bottom + window.scrollY);
  track.style.minHeight = `${Math.ceil(full - below)}px`;
}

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
 * @param options `row` はタブの並び、`current` は選ばれているタブの位置、`count` はタブの数。
 *   `go` は、タブへ移る関数で、移り終えたら解決する Promise を返す。ページの位置は、ここが決めるので、動かしてはいけない。
 *   `lastMove` は、最後に始まった画面の移動を見分ける値を返す。指を離してから着くまでに変わっていれば、人がほかの操作をしたので、そちらに任せる。
 *   `onProgress` は、指が動くたびと、離したときに呼ぶ関数。離して戻るときは、`next` が undefined である。
 */
export function useTabSwipe(options: {
  readonly row: RefObject<HTMLElement | null>;
  readonly current: number;
  readonly count: number;
  readonly go: (index: number) => Promise<void>;
  readonly lastMove: () => unknown;
  readonly onProgress: (progress: SwipeProgress) => void;
}) {
  const swipe = use(SwipeContext);
  const reduced = usePrefersReducedMotion();
  const latest = useRef({ ...options, reduced });
  useLayoutEffect(() => {
    latest.current = { ...options, reduced };
  });
  // 払って移っている間の、着いた本文の上端。本文が替わったときに使う。
  const landing = useRef<{
    readonly to: number;
    readonly top: number;
    readonly keeps: boolean;
  }>(null);
  // 払いの途中の覚えを、初めに戻す。
  const forget = useRef<(arrives: boolean) => void>(null);
  const { current } = options;

  // 隣だった本文がふつうの並びに入るのと同じ描画で、帯のずれを外す。
  // タブを押すなど、払い以外で替わったときも通る。途中の払いは、そこでやめる。
  useLayoutEffect(() => {
    const track = swipe?.track.current;
    if (swipe === null || !track) return;
    // 着くのを待つ間に、ほかのタブを押していれば、そのタブはふつうに開く。
    const at = landing.current?.to === current ? landing.current : null;
    landing.current = null;
    forget.current?.(at !== null);
    for (const slide of track.getAnimations()) slide.cancel();
    track.style.removeProperty("transform");
    track.style.removeProperty(NEIGHBOUR_TOP);
    delete track.dataset["keepsScroll"];
    swipe.build(undefined);
    if (at === null) {
      track.style.removeProperty("min-height");
      return;
    }
    holdPlace(track, at.top);
    // 着いたタブへフォーカスを移すときに、隠れているタブの並びまで、引き戻させない(use-focus-on-navigation.ts)。
    if (at.keeps) track.dataset["keepsScroll"] = "true";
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
    // 隣の本文を出す所。
    let spot = { top: 0, hidden: 0, scroll: 0 };
    // 離した後に、また指が触れたか。
    let touched = false;
    // 窓に固定しているものを、元に戻す。
    let release: (() => void) | undefined;
    let releaseTimer: ReturnType<typeof setTimeout> | undefined;
    const listening = new AbortController();
    const { signal } = listening;

    const letGo = () => {
      clearTimeout(releaseTimer);
      release?.();
      release = undefined;
    };
    // 見えているものを、そのまま窓に固定する。ページの位置を大きく変えても、動いたり消えたりして見えないようにするため。
    // iPhone の Safari は、今見えている所の近くしか描いていない。遠くへ移ると、描き終わるまでの数コマ、本文と上の帯が消えるため。
    const hold = (next: number) => {
      letGo();
      const freeHeader = fixHeader(area);
      const panel = swipe.panels.get(next);
      const uncover = panel === undefined ? undefined : coverWith(panel, area);
      release = () => {
        freeHeader();
        uncover?.();
      };
      releaseTimer = setTimeout(letGo, HOLD_MS);
    };
    forget.current = (arrives) => {
      // 払って着いたときは、描き終わるまで固定しておく。
      if (!arrives) letGo();
      start = undefined;
      sideways = false;
      sliding = false;
      offset = 0;
      facing = undefined;
    };
    // 滑っている間に、タブが替わったか、画面を離れたか。
    const interrupted = (from: number) =>
      signal.aborted || latest.current.current !== from;
    // 描き直さずに、`besideStyle` と同じ値を直に書き替える。
    const reveal = (index: number, revealed: boolean) => {
      const side = index - latest.current.current;
      // もう選ばれているタブは、隣ではない。
      if (side === 0) return true;
      const panel = swipe.panels.get(index);
      if (panel === undefined) return false;
      Object.assign(panel.style, revealStyle(side, revealed));
      return true;
    };
    const face = (next: number | undefined) => {
      if (next === facing) return;
      if (facing !== undefined) reveal(facing, false);
      facing = next;
      if (next === undefined) return;
      spot = landingOf({
        pinned: pinnedBottom(area),
        top: track.getBoundingClientRect().top,
        scrolled: window.scrollY,
      });
      track.style.setProperty(NEIGHBOUR_TOP, `${spot.hidden}px`);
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
      const from = latest.current.current;
      latest.current.onProgress({
        next: undefined,
        ratio: 0,
        slidesFor: RETURN_MS,
      });
      const slide = await slideTo(0, RETURN_MS);
      if (interrupted(from)) return;
      slide.cancel();
      track.style.removeProperty("transform");
      track.style.removeProperty("min-height");
      face(undefined);
      swipe.build(undefined);
      sliding = false;
    };
    // 滑っている間にページが流されたら、その分をずらす。隣の本文も、ページと一緒に動いているため。
    const followScroll = () => {
      const drift = window.scrollY - (spot.scroll + spot.hidden);
      spot = {
        ...spot,
        top: spot.top - drift,
        scroll: spot.scroll + drift,
      };
    };
    // 流して隠れた先頭から見せるために、ページを流す。隣の本文も同じだけ上げるので、見えている中身は動かない。
    // 本文を入れ替えるのは、位置が落ち着いてからにする。ページの長さと位置を同時に変えると、iPhone の Safari が、古い位置を1コマか2コマ描くため。
    const moveUp = async (next: number, stopped: () => boolean) => {
      followScroll();
      // 本文が替わって短くなる一瞬に、ページを上へ戻させない。
      track.style.minHeight = `${window.innerHeight - spot.top}px`;
      if (spot.hidden === 0) return;
      // 滑っている間に、もう次の指が流し始めていれば、固定しない。固定すると、指に付いてこない。
      if (!touched) hold(next);
      // 重ねた写しが描かれてから動かす。
      await new Promise<void>((resolve) => afterPaint(resolve));
      if (stopped()) {
        letGo();
        return;
      }
      followScroll();
      // 隠れていたタブの並びが、上の帯の裏に薄く出る。急に出さず、静かに現す。
      latest.current.row.current?.animate(
        { opacity: [0, 1] },
        { duration: ROW_FADE_MS },
      );
      track.style.setProperty(NEIGHBOUR_TOP, "0px");
      window.scrollTo({ top: spot.scroll, behavior: "instant" });
      // 人が流したのではないので、下の帯の大きさを変えさせない(`use-bar-shrink.ts`)。
      noteOwnScroll(window.scrollY);
      await new Promise((resolve) => setTimeout(resolve, SCROLL_SETTLES_MS));
    };
    const moveBack = () => {
      track.style.removeProperty("min-height");
      if (spot.hidden === 0) return;
      letGo();
      track.style.setProperty(NEIGHBOUR_TOP, `${spot.hidden}px`);
      window.scrollTo({ top: spot.scroll + spot.hidden, behavior: "instant" });
      noteOwnScroll(window.scrollY);
    };
    const arrive = async (next: number, velocity: number, side: number) => {
      const to = side * (track.clientWidth + TAB_GAP);
      const ms = slideDuration(Math.abs(to - offset), velocity);
      const { current: from, lastMove, onProgress } = latest.current;
      let move = lastMove();
      const moved = () => lastMove() !== move;
      const stopped = () => interrupted(from) || moved();
      touched = false;
      onProgress({ next, ratio: 1, slidesFor: ms });
      await slideTo(to, ms);
      if (!stopped()) await moveUp(next, stopped);
      if (interrupted(from)) return;
      if (!moved()) {
        landing.current = {
          to: next,
          top: spot.top,
          keeps: spot.hidden > 0,
        };
        const going = latest.current.go(next);
        move = lastMove();
        await going.catch(() => undefined);
        // 着いていれば、本文が替わった描画が、片づけを終えている。
        if (landing.current === null || signal.aborted) return;
        landing.current = null;
        // 読めずに着けなかったときだけ、ページの位置も戻す。ほかの所へ移り始めていれば、そこの位置を乱さない。
        if (!moved()) moveBack();
      }
      // 着かなかったので、元の本文を戻す。
      await settle();
    };
    const down = (event: PointerEvent) => {
      // 固定したままだと、流し始めた指に付いてこない。
      letGo();
      touched = true;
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
    area.addEventListener("pointerdown", down, { signal });
    area.addEventListener("pointermove", move, { signal });
    area.addEventListener("pointerup", up, { signal });
    area.addEventListener("pointercancel", up, { signal });
    return () => {
      listening.abort();
      letGo();
      area.style.removeProperty("touch-action");
    };
  }, [swipe]);
}
