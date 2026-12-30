// 履歴の項目の `state` に置く、面の項目の深さ。画面そのものの項目では 0 か、無い。
const DEPTH_KEY = "surfaceDepth";
// ルーター(TanStack Router)が `state` に置く、画面の並びの位置。面の項目では、下の画面と同じ値になる。
const SCREEN_INDEX_KEY = "__TSR_index";
// 項目を片づける移動が着くのを待つ上限(ms)。着かなければ諦め、待たせた画面の移動を通す。
// 履歴に、印の示す画面が残っていないとき(ブラウザが、最後の項目だけを復元したときなど)に起きる。
const TRIP_LIMIT_MS = 1000;

type Url = string | URL | null;

/** `popstate` の知らせのうち、使う部分。 */
type Move = {
  readonly state: unknown;
  readonly hasUAVisualTransition: boolean;
  readonly stopImmediatePropagation: () => void;
};

/** ブラウザのうち、使う部分。 */
type HistoryWindow = {
  readonly history: {
    readonly state: unknown;
    pushState: (state: unknown, unused: string, url?: Url) => void;
    replaceState: (state: unknown, unused: string, url?: Url) => void;
    go: (delta?: number) => void;
  };
  readonly location: { readonly href: string };
  readonly addEventListener: (
    type: "popstate",
    listener: (event: Move) => void,
    options: { readonly capture: true },
  ) => void;
  readonly setTimeout: (run: () => void, ms: number) => unknown;
};

/** 開いている面。 */
export type Surface = {
  /** 面が閉じたときに呼ぶ。足した項目を片づける。2度目からは何もしない。 */
  readonly remove: () => void;
};

/** 開いている面を、履歴に載せる入れ物。 */
export type SurfaceHistory = {
  /**
   * 開いた面を載せる。
   *
   * `goBack` は、この面から1つ戻られたときに呼ばれる。閉じたら、呼ばれた側が `remove` を呼ぶ。
   * 閉じなければ(保存の途中など)、項目を足し直す。
   */
  readonly add: (goBack: () => void) => Surface;
};

function numberIn(state: unknown, key: string): number | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const value: unknown = Reflect.get(state, key);
  return typeof value === "number" ? value : undefined;
}

const depthOf = (state: unknown) => numberIn(state, DEPTH_KEY) ?? 0;
const screenIndexOf = (state: unknown) => numberIn(state, SCREEN_INDEX_KEY);

function withDepth(state: unknown, depth: number): object {
  return {
    ...(typeof state === "object" ? state : undefined),
    [DEPTH_KEY]: depth,
  };
}

/**
 * 開いている面を、ブラウザの履歴に載せる。「戻る」(スマホの端からのスワイプなど)で、画面は動かさず、面だけを閉じるため。
 *
 * 面を開くと、今の画面と同じ URL の項目を1つ足す。そこから戻られたら面を閉じ、ルーターには伝えない。
 * ほかの方法で閉じたら、足した項目を片づける。
 *
 * 足した項目は、アプリのほかの所からは見えないようにする。
 * - 面を開いたまま画面を移ると、足した項目を、移る先で置き換える
 * - 面を開いたまま URL を書き換えると(フィルターなど)、下の画面の項目にも書く
 * - `history.go` は、足した項目を数えずに戻る
 *
 * ルーターより先に作る。`popstate` を先に受け、ルーターが控える `pushState` と `replaceState` を差し替えておくため。
 *
 * @param win ブラウザの `window`。
 * @param closeAtOnce 渡した関数を、閉じる動きなしで行う関数。ブラウザが自分で面を滑らせて戻したときに使う。
 *   もう見えなくなった面を、閉じる動きで、もう一度見せないためである。
 * @returns 面を載せる入れ物。
 */
export function createSurfaceHistory(
  win: HistoryWindow,
  closeAtOnce: (close: () => void) => void,
): SurfaceHistory {
  const { history } = win;
  const browser = {
    push: history.pushState.bind(history),
    replace: history.replaceState.bind(history),
    go: history.go.bind(history),
  };

  // 開いている面。下から順。
  const surfaces: { readonly goBack: () => void }[] = [];
  // 今いる項目の、面の深さと、画面の位置。
  let depth = depthOf(history.state);
  let screenIndex = screenIndexOf(history.state);
  // 面の項目の上で書き換えた画面。下の項目へ移ったら、そこにも書く。
  let rewritten:
    { readonly state: unknown; readonly url: Url | undefined } | undefined =
    depth > 0 ? { state: history.state, url: win.location.href } : undefined;
  // 項目を片づける移動が、着くのを待っているか。その番号で、過ぎた移動の上限と見分ける。
  let trip: number | undefined;
  let trips = 0;
  // 着くのを待っている、アプリからの操作。
  let waiting: (() => void)[] = [];
  let scheduled = false;

  const writeScreen = () => {
    if (
      rewritten === undefined ||
      screenIndexOf(rewritten.state) !== screenIndex
    ) {
      return;
    }
    browser.replace(withDepth(rewritten.state, depth), "", rewritten.url);
    if (depth === 0) rewritten = undefined;
  };

  // 足した項目の数を、開いている面の数に揃える。
  const settle = () => {
    scheduled = false;
    if (trip !== undefined) return;
    while (depth < surfaces.length) {
      depth += 1;
      browser.push(withDepth(history.state, depth), "");
    }
    if (depth === surfaces.length) return;
    trips += 1;
    const started = trips;
    trip = started;
    browser.go(surfaces.length - depth);
    win.setTimeout(() => {
      if (trip !== started) return;
      depth = 0;
      browser.replace(withDepth(history.state, depth), "");
      land();
    }, TRIP_LIMIT_MS);
  };

  // 同じ時に閉じて開く面(メニューからダイアログを開くなど)で、項目を片づけて足し直さないよう、少し待ってまとめる。
  const settleSoon = () => {
    if (scheduled) return;
    scheduled = true;
    win.setTimeout(settle, 0);
  };

  function land() {
    trip = undefined;
    writeScreen();
    const actions = waiting;
    waiting = [];
    for (const action of actions) action();
    settleSoon();
  }

  const whenLanded = (action: () => void) => {
    if (trip === undefined) action();
    else waiting.push(action);
  };

  const closeDownTo = (kept: number) => {
    for (const surface of surfaces.slice(kept).toReversed()) surface.goBack();
  };

  // 新しい画面を開くと、同じ位置から先にあった画面はなくなる。その書き換えも忘れる。
  const forgetFrom = (index: number | undefined) => {
    const kept = screenIndexOf(rewritten?.state);
    if (kept === undefined || index === undefined || kept >= index) {
      rewritten = undefined;
    }
  };

  history.pushState = (state, _unused, url) => {
    whenLanded(() => {
      const move = depth > 0 ? browser.replace : browser.push;
      depth = 0;
      screenIndex = screenIndexOf(state);
      forgetFrom(screenIndex);
      move(withDepth(state, depth), "", url);
    });
  };
  history.replaceState = (state, _unused, url) => {
    whenLanded(() => {
      screenIndex = screenIndexOf(state);
      browser.replace(withDepth(state, depth), "", url);
      if (depth > 0) rewritten = { state, url: url ?? win.location.href };
    });
  };
  history.go = (delta = 0) => {
    whenLanded(() => browser.go(delta < 0 ? delta - depth : delta));
  };

  win.addEventListener(
    "popstate",
    (event) => {
      const from = { depth, screenIndex };
      depth = depthOf(event.state);
      screenIndex = screenIndexOf(event.state);
      if (trip !== undefined) {
        event.stopImmediatePropagation();
        land();
        return;
      }
      writeScreen();
      const sameScreen =
        screenIndex !== undefined && screenIndex === from.screenIndex;
      if (!sameScreen || (from.depth === 0 && depth === 0)) {
        // ルーターに任せる。閉じた面の項目に着いたときだけ、着いた後で、その画面の項目へ移る。
        if (depth > 0) settleSoon();
        return;
      }
      event.stopImmediatePropagation();
      const close = () => closeDownTo(depth);
      if (event.hasUAVisualTransition) closeAtOnce(close);
      else close();
      settleSoon();
    },
    { capture: true },
  );

  if (depth > 0) settleSoon();

  return {
    add(goBack) {
      const surface = { goBack };
      surfaces.push(surface);
      settleSoon();
      return {
        remove() {
          const index = surfaces.indexOf(surface);
          if (index === -1) return;
          surfaces.splice(index, 1);
          settleSoon();
        },
      };
    },
  };
}
