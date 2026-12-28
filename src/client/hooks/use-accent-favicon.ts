import { useEffect } from "react";

import { useAccent } from "@/client/hooks/use-accent";
import { faviconSvg } from "@/client/lib/accent-favicon";

/** favicon の月を、今のアクセント色に合わせる。アプリに1つだけ置く。 */
export function useAccentFavicon() {
  const { accent } = useAccent();

  useEffect(() => {
    const apply = () => {
      // 色の値は globals.css だけが持つので、当たっている値を読む。favicon の中では CSS の変数を使えない。
      const color = getComputedStyle(document.documentElement)
        .getPropertyValue("--primary-dark")
        .trim();
      const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (color === "" || link === null) return;
      link.href = `data:image/svg+xml,${encodeURIComponent(faviconSvg(color))}`;
    };

    apply();
    // main.tsx は async なので、スタイルシートより先に動くことがある。読み終えたら、もう1回当てる。
    if (document.readyState === "complete") return undefined;
    window.addEventListener("load", apply, { once: true });
    return () => window.removeEventListener("load", apply);
  }, [accent]);
}
