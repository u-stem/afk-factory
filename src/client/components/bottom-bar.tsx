import { createLink, useRouterState } from "@tanstack/react-router";
import { type LucideIcon, MenuIcon, MessageCircleIcon } from "lucide-react";
import { m } from "motion/react";
import type { MouseEvent, Ref } from "react";

import { NAV_SCREENS } from "@/client/components/nav-screens";
import { useOnPhone } from "@/client/components/phone-mode";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { useStayOn, useStayOnList } from "@/client/hooks/use-stay-on";
import { FLOATING_SURFACE } from "@/client/lib/floating-surface";
import { intentPreload } from "@/client/lib/intent-preload";
import { isMenuPath, MENU_SCREEN } from "@/client/lib/menu-screen";
import { tapMotion } from "@/client/lib/motion";
import { drawnLocation } from "@/client/lib/navigation-state";
import { belongsToStats, staysOnStats } from "@/client/lib/stats-path";
import { cn } from "@/client/lib/utils";
import { isWorkItemsPath } from "@/client/lib/work-items-path";

// 押下の反応を付けるため、TanStack の Link を motion の要素で作る。
const MotionLink = createLink(m.a);

const ITEM_CLASS =
  "flex h-12 w-full flex-col items-center justify-center gap-0.5 rounded-full text-[10px] leading-none font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&>svg]:size-[22px] [&>svg]:stroke-[1.9]";

const scrollToTop = (reduceMotion: boolean) =>
  window.scrollTo({ top: 0, behavior: reduceMotion ? "instant" : "smooth" });

/**
 * 選ばれた項目の地。選んだ項目へ滑って移り、選ばれた項目を押している間は、項目と一緒に縮む。
 *
 * 位置は、項目の並びの何番目かで決め、画面では測らない。そのため、`layoutId` は使わない。
 * iPhone の Safari は、スクロールの位置が変わる間、画面に固定した帯の位置を、ずれた値で答えることがある。
 * 測る作りでは、そのずれを地の動きとみなし、地が上から降ってくる。
 */
function SelectedGround({
  index,
  reduceMotion,
}: {
  index: number;
  reduceMotion: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      // 項目は同じ幅で、間は 0.125rem(ul の gap-0.5)、両端は 0.25rem(帯の p-1)である。
      // 滑る長さと曲線は、ほかの選択の地(`SELECTION_SLIDE`)と、縮む大きさは、項目(`tapMotion`)と同じにする。
      // 位置は `transform` ではなく `translate` に書く。`scale` が、置いた後の場所で縮めるようにするため。
      className={cn(
        "absolute inset-y-1 left-1 -z-10 w-[calc((100%-0.75rem)/3)] rounded-full bg-sidebar-selected [transition:translate_400ms_cubic-bezier(0.22,1,0.36,1),scale_200ms_cubic-bezier(0.22,1,0.36,1)]",
        !reduceMotion && "group-has-[a[aria-current]:active]/bar:scale-96",
      )}
      style={{ translate: `calc(${index} * (100% + 0.125rem))` }}
    />
  );
}

/**
 * 画面へ移る項目。
 * `readsAhead` の行き先は、触れたときに読み始める(`intentPreload`)。
 */
function BarLink({
  to,
  icon: Icon,
  label,
  readsAhead = false,
  isActive,
  onClick,
}: {
  to: "/" | "/stats" | "/menu";
  icon: LucideIcon;
  label: string;
  readsAhead?: boolean;
  isActive: boolean;
  onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const onPhone = useOnPhone();
  return (
    <MotionLink
      to={to}
      preload={intentPreload({ readsAhead, isActive, onPhone })}
      aria-current={isActive ? "page" : undefined}
      onClick={onClick}
      className={cn(ITEM_CLASS, isActive && "font-semibold text-primary-text")}
      {...tapMotion(reduceMotion)}
    >
      <Icon />
      {label}
    </MotionLink>
  );
}

/**
 * スマホの幅で、画面の下に浮かべる帯。サイドバーと、右下のアシスタントのボタンの代わりである。
 *
 * 帯には、「タスク」と「統計」と、ほかの画面への入口の「メニュー」(`MenuPage`)だけを置く。
 * どの画面にいても、その画面が属する項目を、選ばれた状態にする。
 * 質問は、帯の右隣の丸いボタンから開く。タスクの追加は、一覧の上の帯にある(`AddWorkItemButton`)。
 * 出すかどうかは CSS の幅だけで決める。スクリプトで決めると、開いた直後に一瞬遅れて出るため。
 * 高さと下の余白は、`index.css` の `--bottom-bar-*` にある。本文の余白、トースト、決める操作の帯が、同じ値を使う。
 *
 * @param askButton 質問のボタン。閉じたときに、ここへフォーカスを戻す。
 * @param onAsk アシスタントを開く関数。
 */
export function BottomBar({
  askButton,
  onAsk,
}: {
  askButton: Ref<HTMLButtonElement>;
  onAsk: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const shown = useRouterState({
    select: (state) => {
      const { pathname } = drawnLocation(state);
      if (isWorkItemsPath(pathname)) return "workItems";
      if (belongsToStats(pathname)) return "stats";
      return isMenuPath(pathname) ? "menu" : undefined;
    },
  });
  const toTop = () => scrollToTop(reduceMotion);
  const stayOnList = useStayOnList("", toTop);
  // 提案の一覧と詳細で押したときは、上の階層の統計へ移る。
  const stayOnStats = useStayOn(staysOnStats, toTop);
  // 「メニュー」の先の画面で押したときは、上の階層の「メニュー」へ移る(iOS のタブと同じ)。
  const stayOnMenu = useStayOn(
    (resolved, target) => target === MENU_SCREEN.href && resolved === target,
    toTop,
  );
  // 選ばれた地の位置も、この並びの何番目かで決まる。
  const items = [
    { screen: "workItems", ...NAV_SCREENS.workItems, onClick: stayOnList },
    { screen: "stats", ...NAV_SCREENS.stats, onClick: stayOnStats },
    {
      screen: "menu",
      to: "/menu",
      icon: MenuIcon,
      label: MENU_SCREEN.title,
      onClick: stayOnMenu,
    },
  ] as const;
  const index = items.findIndex(({ screen }) => screen === shown);

  return (
    <nav
      aria-label="メイン"
      data-bottom-bar
      className={cn(
        "fixed inset-x-0 bottom-0 z-30 px-4 pb-(--bottom-bar-inset) md:hidden",
        // 帯の周りで本文が切れて見えないよう、下へ向かって地の色に溶かす。
        "before:pointer-events-none before:absolute before:inset-x-0 before:-top-4 before:bottom-0 before:-z-10 before:bg-linear-to-t before:from-background before:to-transparent",
      )}
    >
      <div className="mx-auto flex max-w-md items-center gap-2.5">
        <div
          className={cn(
            FLOATING_SURFACE,
            "group/bar relative isolate h-(--bottom-bar-height) min-w-0 flex-1 p-1",
          )}
        >
          {index >= 0 && (
            <SelectedGround index={index} reduceMotion={reduceMotion} />
          )}
          <ul className="flex h-full items-center gap-0.5 *:min-w-0 *:flex-1">
            {items.map(({ screen, ...item }) => (
              <li key={screen}>
                <BarLink {...item} isActive={shown === screen} />
              </li>
            ))}
          </ul>
        </div>
        {/* 帯は、画面を移るものだけにする。質問は、どの画面でもその場で開くので、帯の外に置く。 */}
        <m.button
          ref={askButton}
          type="button"
          aria-label="アシスタントに聞く"
          aria-haspopup="dialog"
          onClick={onAsk}
          className={cn(
            FLOATING_SURFACE,
            "grid size-(--bottom-bar-height) shrink-0 place-items-center outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
          )}
          {...tapMotion(reduceMotion)}
        >
          <MessageCircleIcon className="size-[22px] stroke-[1.9]" />
        </m.button>
      </div>
    </nav>
  );
}
