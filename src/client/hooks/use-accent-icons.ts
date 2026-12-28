import { useEffect } from "react";

import { useAccent } from "@/client/hooks/use-accent";
import { faviconSvg } from "@/client/lib/accent-favicon";
import { ACCENT_LINKS, inAccent } from "@/client/lib/accent-icons";

/**
 * アイコンの月を、今のアクセント色に合わせる。アプリに1つだけ置く。
 *
 * favicon は、その場で描き直す。アプリとして足すときのアイコンは、その色の画像を指し直す。
 */
export function useAccentIcons() {
  const { accent } = useAccent();

  useEffect(() => {
    for (const { rel, path } of ACCENT_LINKS) {
      const link = document.querySelector<HTMLLinkElement>(
        `link[rel="${rel}"]`,
      );
      if (link !== null) link.href = inAccent(path, accent);
    }
  }, [accent]);

  useEffect(() => {
    const apply = () => {
      // 色の値は globals.css だけが持つので、当たっている値を読む。favicon の中では CSS の変数を使えない。
      const style = getComputedStyle(document.documentElement);
      const moon = {
        onBlack: style.getPropertyValue("--primary-dark").trim(),
        onWhite: style.getPropertyValue("--primary-light").trim(),
      };
      const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (moon.onBlack === "" || link === null) return;
      link.href = `data:image/svg+xml,${encodeURIComponent(faviconSvg(moon))}`;
    };

    apply();
    // main.tsx は async なので、スタイルシートより先に動くことがある。読み終えたら、もう1回当てる。
    if (document.readyState === "complete") return undefined;
    window.addEventListener("load", apply, { once: true });
    return () => window.removeEventListener("load", apply);
  }, [accent]);
}
