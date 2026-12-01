import { useCallback, useState } from "react";
import { flushSync } from "react-dom";
import {
  getRevealRadius,
  nextTheme,
  THEME_STORAGE_KEY,
  type Theme,
} from "@/client/lib/theme";

const REVEAL_DURATION_MS = 550;
const REVEAL_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

type Point = { x: number; y: number };

function readCurrentTheme(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function saveTheme(theme: Theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // プライベートモードや容量の上限で、保存できないことがある。
    // その場合も、今の画面にはテーマが効いているので、何もしない。
  }
}

function canAnimateReveal() {
  return (
    "startViewTransition" in document &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * ライトとダークのテーマを扱う。
 *
 * @returns 今のテーマと、テーマを切り替えて保存する `toggle`。
 *     `toggle` に点 `origin` を渡すと、その点から円を広げて新しいテーマを見せる。
 *     演出できない環境では、即座に切り替える。
 */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readCurrentTheme);

  const toggle = useCallback((origin?: Point) => {
    const apply = () => {
      // 演出の途中でもう一度押されても正しく切り替わるよう、state ではなく DOM から決める。
      const next = nextTheme(readCurrentTheme());
      // View Transition は、このコールバックの直後に DOM を撮るので、
      // React の更新を同期的に反映させる。
      flushSync(() => setTheme(next));
      document.documentElement.classList.toggle("dark", next === "dark");
      saveTheme(next);
    };

    if (origin === undefined || !canAnimateReveal()) {
      apply();
      return;
    }

    const { x, y } = origin;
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
      .startViewTransition(apply)
      .ready.then(revealCircle, ignoreSkipped);
  }, []);

  return { theme, toggle };
}
