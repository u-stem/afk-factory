import {
  Link,
  type LinkOptions,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { LayoutGroup, m } from "motion/react";
import { type MouseEvent, useEffect, useId, useRef, useState } from "react";

import { useTabSwipe } from "@/client/components/tab-swipe";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { afterPaint } from "@/client/lib/after-paint";
import { isPlainClick } from "@/client/lib/click";
import { SELECTION_SLIDE } from "@/client/lib/motion";
import { expectSwipeTo } from "@/client/lib/swipe-arrival";
import { SLIDE_EASE } from "@/client/lib/tab-swipe";
import { cn } from "@/client/lib/utils";

/**
 * タブの1つ。`link` は、そのタブの画面への行き先で、`linkOptions` で作る。
 */
export type PageTab = {
  readonly label: string;
  readonly link: LinkOptions;
};

/**
 * ページの見出しの下に置くタブの並び。タブは、画面を移るリンクである。
 *
 * タスクの詳細(説明、状況、作業ログ)と、統計(概要、品質など)で使う。タブは2つ以上で、それぞれ同じページの子のルートにする。
 * タブをまたいで残る、ページの枠に置く。
 * 選ばれているタブの下線は、選んだタブへ滑って移る。
 * ほかの対象のページへ移ったときは、画面の移動と同じく、下線を滑らせない。
 * そのときは枠ごと作り直される(`key`)ので、`LayoutGroup` の `id`(`useId`)も替わり、前の下線と結び付かない。
 * 選ばれているタブは、ほかのどのタブから移ってきたときにも、フォーカスを受ける。キーボードで、タブの並びから離れないようにするため。
 *
 * @param label 並びの読み上げの名前。
 * @param tabs タブの並び。
 * @param current 選ばれているタブの位置(`tabs` の添字)。
 */
export function PageTabs({
  label,
  tabs,
  current,
}: {
  label: string;
  tabs: readonly PageTab[];
  current: number;
}) {
  const router = useRouter();
  // 下線の layoutId をこの部品の中に閉じ込める。ほかの部品の layoutId と取り合わないため。
  const layoutGroupId = useId();
  const nav = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const underline = useRef<HTMLSpanElement>(null);
  // スマホの幅では、タブを移っても履歴を足さない。端からのスワイプ1回で、ページを開く前の画面へ戻れるようにするため。
  const onPhone = usePhoneWidth();
  // 指を離して、移ると決まったタブ。本文が着くまでの間、文字の色だけを先に移す。着いてから変えると、遅れて見えるため。
  const [aim, setAim] = useState<{
    readonly from: number;
    readonly to: number;
  }>();
  // 押したタブ。印を先に描いてから移る。移り先を組み立てる間は、画面が描き直されず、印も止まるため。
  const [pressed, setPressed] = useState<number>();
  // 移り先のタブ。読み終えるのを待つ間も、印はここに置く。
  const going = useRouterState({
    select: ({ location }) =>
      tabs.findIndex(
        ({ link }) => router.buildLocation(link).pathname === location.pathname,
      ),
  });
  const marked = pressed ?? (going < 0 ? current : going);
  const lit = aim?.from === current ? aim.to : marked;
  const press = (index: number) => (event: MouseEvent<HTMLAnchorElement>) => {
    const tab = tabs[index];
    if (tab === undefined || !isPlainClick(event)) return;
    event.preventDefault();
    setPressed(index);
    // 払って着く途中でも、押したほうを優先する。
    setAim(undefined);
    afterPaint(() => {
      void router.navigate({ ...tab.link, replace: onPhone });
      // 移り始めたら、移り先の位置に任せる。描くのを待つ間に押した、別のタブの印は消さない。
      setPressed((now) => (now === index ? undefined : now));
    });
  };
  // 着いたら忘れる。残すと、元のタブへ戻ったときに、また先のタブの色が付く。
  useEffect(() => setAim(undefined), [current]);
  useTabSwipe({
    row: nav,
    current,
    count: tabs.length,
    // 同じタブを押し直しても変わるよう、行き先ではなく、履歴の鍵で見分ける。
    lastMove: () => router.history.location.state.__TSR_key,
    go: async (index) => {
      const tab = tabs[index];
      if (tab === undefined) return;
      // 指で払って着いたタブには、フォーカスの輪を出さない。タブを押したときと同じにするため。
      // 次にキーを押したら、また出す。
      list.current?.setAttribute("data-swiped", "");
      window.addEventListener(
        "keydown",
        () => list.current?.removeAttribute("data-swiped"),
        { once: true },
      );
      const arrived = expectSwipeTo(router.buildLocation(tab.link).pathname);
      // ページの位置は、本文の着き方に合わせて、`useTabSwipe` が決める。
      await router
        .navigate({ ...tab.link, replace: onPhone, resetScroll: false })
        .finally(arrived);
    },
    // 払っている間、下線も、向かっているタブへ、指と同じ割合だけ寄せる。離した後は、本文と同じ長さで滑らせる。
    onProgress: ({ next, ratio, slidesFor }) => {
      if (slidesFor !== undefined) {
        setAim(next === undefined ? undefined : { from: current, to: next });
      }
      const row = list.current;
      const line = underline.current;
      const from = row?.children[current];
      const to = next === undefined ? undefined : row?.children[next];
      if (line === null) return;
      // 下線の置き場。押したタブの読み込みを待つ間は、中身を見せているタブ(`from`)とは違う。
      const home = line.closest("li");
      line.style.transition =
        slidesFor === undefined
          ? "none"
          : `left ${slidesFor}ms ${SLIDE_EASE}, right ${slidesFor}ms ${SLIDE_EASE}`;
      if (
        !(from instanceof HTMLElement) ||
        !(to instanceof HTMLElement) ||
        home === null
      ) {
        line.style.left = "0px";
        line.style.right = "0px";
        return;
      }
      const rightOf = (tab: HTMLElement) => tab.offsetLeft + tab.offsetWidth;
      const left = from.offsetLeft + (to.offsetLeft - from.offsetLeft) * ratio;
      const right = rightOf(from) + (rightOf(to) - rightOf(from)) * ratio;
      line.style.left = `${left - home.offsetLeft}px`;
      line.style.right = `${rightOf(home) - right}px`;
    },
  });
  // 横へ流れているとき、選ばれているタブを見える所に置く。
  // `scrollIntoView` は使わない。タブの並びが画面の外にあると、ページも縦に動かすため。
  useEffect(() => {
    const row = list.current;
    const tab = row?.children[current];
    if (row === null || tab === undefined) return;
    const shown = row.getBoundingClientRect();
    const { left, right } = tab.getBoundingClientRect();
    // 流す位置の端数は切り捨てられるので、切り上げておく。切り捨てると、選ばれているタブの端が欠ける。
    row.scrollLeft +=
      Math.ceil(Math.max(0, right - shown.right)) -
      Math.ceil(Math.max(0, shown.left - left));
  }, [current]);

  return (
    <LayoutGroup id={layoutGroupId}>
      <nav
        ref={nav}
        aria-label={label}
        // スマホの幅では、画面の右端まで伸ばす。続きのタブが端で切れて見え、流せることが分かる。本文の余白と同じだけ、はみ出す。並びは、左の端にも伸ばす。
        className="border-b border-border max-md:-mr-5"
      >
        {/* 最初のタブの文字を、見出しの左端に揃えるため。押せる範囲と地は、その分だけ左へはみ出す。 */}
        {/* 狭い幅では、タブの間を空けない。1行に収まるタブを増やすため。 */}
        {/* それでも収まらなければ、折り返さずに横へ流す。流せることは、端で切れた文字で分かるので、スクロールバーは出さない。 */}
        <ul
          ref={list}
          className="-mb-px -ml-3 flex overflow-x-auto overflow-y-hidden [scrollbar-width:none] max-md:-ml-5 max-md:pr-5 max-md:pl-2 sm:gap-1"
        >
          {tabs.map((tab, index) => {
            const selected = index === current;
            // 選ばれているタブがフォーカスを受ける、移る前の画面。ほかのタブすべてで、空白で区切る(`decideArrivalFocus`)。
            const arrivalFrom = selected
              ? tabs
                  .filter((_, otherIndex) => otherIndex !== index)
                  .map((other) => router.buildLocation(other.link).pathname)
                  .join(" ")
              : undefined;
            return (
              <li key={index}>
                <Link
                  {...tab.link}
                  replace={onPhone}
                  // 既定の前方一致では、子のタブを開いているときに最初のタブも選ばれた扱いになるため、完全一致にする。
                  // 作業ログの回(`?run=`)が URL にあっても選ばれた扱いにするため、検索の部分は比べない。
                  activeOptions={{ exact: true, includeSearch: false }}
                  // 選ばれているかは、位置ではなく、描いているタブ(`current`)で決め、自分で付ける。移る先の読み込みを待つ間は、前のタブの本文が出ているため。
                  aria-current={selected ? "page" : undefined}
                  onClick={press(index)}
                  data-arrival-focus={arrivalFrom}
                  className={cn(
                    "group relative inline-flex h-10 items-center text-label font-medium whitespace-nowrap outline-none transition-colors",
                    index === lit
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {/* 地と焦点の輪は、タブの高さいっぱいではなく、文字の周りの角丸の面に出す。 */}
                  <span className="rounded-md px-3 py-1.5 transition-colors group-hover:bg-accent/60 group-focus-visible:ring-[3px] group-focus-visible:ring-ring/50 group-focus-visible:ring-inset in-data-[swiped]:ring-0!">
                    {tab.label}
                  </span>
                  {index === marked && (
                    <span
                      ref={underline}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 bottom-0"
                    >
                      <m.span
                        layoutId="page-tab-underline"
                        transition={SELECTION_SLIDE}
                        // 角の丸みは style に書く。className の値は、下線の伸び縮みで歪む。
                        style={{ borderRadius: 1 }}
                        className="absolute inset-x-3 bottom-0 h-0.5 bg-foreground"
                      />
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </LayoutGroup>
  );
}
