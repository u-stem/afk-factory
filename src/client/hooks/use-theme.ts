import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

import {
  getRevealRadius,
  nextTheme,
  parseThemePreference,
  resolveTheme,
  type Theme,
  THEME_COLORS,
  THEME_STORAGE_KEY,
  type ThemePreference,
} from "@/client/lib/theme";

const REVEAL_DURATION_MS = 550;
const REVEAL_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

type Point = { x: number; y: number };

type ThemeState = { preference: ThemePreference; theme: Theme };

// 追加と削除で同じオブジェクトを使うため、1 つだけ作る。
const darkQuery = matchMedia("(prefers-color-scheme: dark)");

function readCurrentTheme(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function readSavedPreference(): ThemePreference {
  try {
    return parseThemePreference(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    // 保存が読めなければ、インラインスクリプトと同じく OS の設定に従う。
    return parseThemePreference(null);
  }
}

function savePreference(preference: ThemePreference) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // プライベートモードや容量の上限で、保存できないことがある。
    // その場合も、今の画面にはテーマが効いているので、何もしない。
  }
}

// サイドバーと設定画面が同じ状態を見るよう、状態はモジュールで 1 つだけ持つ。
// 見た目のテーマは、インラインスクリプトが描画前に当てた DOM から読む(ちらつき対策 F2)。
let state: ThemeState = {
  preference: readSavedPreference(),
  theme: readCurrentTheme(),
};
const listeners = new Set<() => void>();

function setState(next: ThemeState) {
  state = next;
  for (const listener of listeners) listener();
}

/**
 * `update` の間だけ全要素の `transition` を止め、色を 1 フレームで切り替える。
 * `transition-colors` の要素が 150 ms かけて色を変えると、新旧の色が混ざって見えるため。
 */
function withoutTransitions(update: () => void) {
  const root = document.documentElement;
  root.setAttribute("data-theme-switching", "");
  try {
    update();
    // 新しい色を、transition なしの状態で計算させ切る。
    // 属性を外した後に初めて計算されると、その時点から transition が始まってしまう。
    root.getBoundingClientRect();
  } finally {
    root.removeAttribute("data-theme-switching");
  }
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  // ブラウザの枠の色も合わせる。ライト用とダーク用の 2 つの meta を、どちらも同じ値にする。
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute("content", THEME_COLORS[theme]);
  }
}

function handleSystemChange(event: MediaQueryListEvent) {
  if (state.preference !== "system") return;
  const theme: Theme = event.matches ? "dark" : "light";
  withoutTransitions(() => {
    applyTheme(theme);
    setState({ preference: "system", theme });
  });
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    darkQuery.addEventListener("change", handleSystemChange);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      darkQuery.removeEventListener("change", handleSystemChange);
    }
  };
}

function getSnapshot() {
  return state;
}

function commit(preference: ThemePreference) {
  const theme = resolveTheme(preference, darkQuery.matches);
  // View Transition は、このコールバックの直後に DOM を撮るので、
  // React の更新を同期的に反映させる。
  withoutTransitions(() => {
    flushSync(() => setState({ preference, theme }));
    applyTheme(theme);
  });
  savePreference(preference);
}

function canAnimateReveal() {
  return (
    "startViewTransition" in document &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function revealFrom({ x, y }: Point, update: () => void) {
  const radius = getRevealRadius({
    x,
    y,
    width: window.innerWidth,
    height: window.innerHeight,
  });
  const revealCircle = () => {
    document.documentElement.animate(
      {
        clipPath: [
          `circle(0px at ${x}px ${y}px)`,
          `circle(${radius}px at ${x}px ${y}px)`,
        ],
      },
      {
        duration: REVEAL_DURATION_MS,
        easing: REVEAL_EASING,
        pseudoElement: "::view-transition-new(root)",
      },
    );
  };
  // 演出の途中でもう一度押すなどして遷移が飛ばされると、`ready` は reject される。
  // その時点でテーマは切り替わっているので、無視する。
  const ignoreSkipped = () => undefined;
  void document
    .startViewTransition(update)
    .ready.then(revealCircle, ignoreSkipped);
}

// 演出の完了前に別の選択が来ても最後の選択に落ち着くよう、直近の選択を覚えておく。
let requestedPreference: ThemePreference = state.preference;

function setPreference(next: ThemePreference, origin?: Point) {
  requestedPreference = next;
  const changesLook =
    resolveTheme(next, darkQuery.matches) !== readCurrentTheme();
  if (origin === undefined || !changesLook || !canAnimateReveal()) {
    commit(next);
    return;
  }
  // 先に受け付けた演出のコールバックが後から走っても、最後に選ばれたテーマを反映する。
  revealFrom(origin, () => commit(requestedPreference));
}

function toggle(origin?: Point) {
  // 演出の途中でもう一度押されても正しく切り替わるよう、state ではなく DOM から決める。
  const apply = () => commit(nextTheme(readCurrentTheme()));
  if (origin === undefined || !canAnimateReveal()) {
    apply();
    return;
  }
  revealFrom(origin, apply);
}

/**
 * テーマを扱う。
 *
 * @returns 選ばれたテーマ `preference`、画面に当たっているテーマ `theme`、
 *     テーマを選んで保存する `setPreference`、今の見た目の反対を選ぶ `toggle`。
 *     `toggle` は `system` を外し、明示のライトかダークにする。
 *     どちらも点 `origin` を渡すと、その点から円を広げて新しいテーマを見せる。
 *     見た目が変わらないときと演出できない環境では、即座に切り替える。
 */
export function useTheme() {
  const { preference, theme } = useSyncExternalStore(subscribe, getSnapshot);
  return { preference, theme, setPreference, toggle };
}
