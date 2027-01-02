import { type ReactNode, type Ref, useLayoutEffect, useRef } from "react";

// 帯の高さを、画面のスクロールの余白(index.css)へ渡す変数。
const HEIGHT_VARIABLE = "--decision-bar-height";

/**
 * 人が決める節の最後に置く、操作の帯。節を読んでいる間は窓の下端に留まり、最後まで読むと節の終わりに収まる。
 *
 * 長い文書でも、開いたときから、何を決めるのかと操作が見えるようにするため。
 * スマホの幅では留めず、節の終わりに置くだけにする。留めると、下の帯と合わせて、文書を読む高さを大きく削るためである。
 * DOM では節の最後に置く。読み上げと Tab の順を、文書を読んでから押す順にするため。
 * 決める前に知ってほしい文とボタンを、一緒に入れる。読まずに押せる所へ、ボタンだけを留めないため。
 * 留め方、留めない窓、文書が帯の下で切れている間だけ引く線は、`index.css` の `data-decision-bar` にある。
 *
 * 高さは、注意の文の長さと幅で変わるので、測って渡す。キーボードで選んだ要素を、帯の裏に隠さないために使う。
 * 下の余白(`pb-4`)は、節の余白に重ねる(`-mb-4`)。節の終わりに収まったときに、余白を足さないため。
 * 左右へ 4px 広く塗る。下を流れる文書の、フォーカスの輪が、帯の横にはみ出さないようにするため。
 */
export function DecisionBar({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = ref.current;
    if (bar === null) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() =>
      root.style.setProperty(HEIGHT_VARIABLE, `${bar.offsetHeight}px`),
    );
    observer.observe(bar);
    // 値は消さない。使うのは帯がある間だけで(index.css)、消すと、入れ替わりで先に入った帯の値まで失うため。
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      data-decision-bar
      className="relative z-10 -mx-1 mt-1 -mb-4 bg-background px-1 pt-3 pb-4 before:pointer-events-none before:absolute before:inset-x-1 before:top-0 before:h-px before:bg-border before:opacity-0 before:transition-opacity"
    >
      {children}
    </div>
  );
}

/**
 * `DecisionBar` のボタンの並び。幅が足りなければ折り返す。
 *
 * サイドバーで本文が狭くなる幅では、右を空ける。窓の下端に留まっている間、右下のアシスタントのボタンの裏に、操作が入らないようにするため。
 * スマホの幅では空けない。窓の下端に留まらないためである。
 * 空ける幅は、アシスタントのボタンの大きさと位置(`assistant-button.tsx`)に合わせる。
 *
 * スマホの幅で、下の帯の裏にある間を、まだ見えていないとみなせるよう、帯がふさぐ高さを付けておく(`useBelowWindow`)。
 */
export function DecisionActions({
  ref,
  children,
}: {
  ref?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div
      ref={ref}
      className="flex flex-wrap items-center gap-2 max-md:scroll-mb-(--floating-actions-bottom) md:max-lg:pr-12"
    >
      {children}
    </div>
  );
}
