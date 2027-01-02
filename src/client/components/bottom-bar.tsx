import { createLink, useRouter, useRouterState } from "@tanstack/react-router";
import { type LucideIcon, MenuIcon, MessageCircleIcon } from "lucide-react";
import { m } from "motion/react";
import {
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  type Ref,
  useState,
} from "react";

import { NAV_SCREENS } from "@/client/components/nav-screens";
import { useOnPhone } from "@/client/components/phone-mode";
import { useBarShrink } from "@/client/hooks/use-bar-shrink";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { useStayOn, useStayOnList } from "@/client/hooks/use-stay-on";
import { isPlainClick } from "@/client/lib/click";
import { FLOATING_SURFACE } from "@/client/lib/floating-surface";
import { intentPreload } from "@/client/lib/intent-preload";
import { isMenuPath, MENU_SCREEN } from "@/client/lib/menu-screen";
import { BAR_SHRINK_MOTION, tapMotion } from "@/client/lib/motion";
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

// 帯の中の何番目かを、CSS の変数で渡す。位置は、そこから計算する。
type PlacedStyle = CSSProperties & { readonly "--place": number };
const placed = (place: number): PlacedStyle => ({ "--place": place });

/**
 * 選ばれた項目の地。選んだ項目へ滑って移り、選ばれた項目を押している間は、項目と一緒に縮む。
 * 帯が縮んでいる間は、残った丸の中に収まる。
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
    <li
      // 一覧の中に置くので `li` にする。項目ではないので、読み上げから外す。
      aria-hidden="true"
      // 滑る長さと曲線は、ほかの選択の地(`SELECTION_SLIDE`)と、縮む大きさは、項目(`tapMotion`)と同じにする。
      // 位置は `transform` ではなく `translate` に書く。`scale` が、置いた後の場所で縮めるようにするため。
      className={cn(
        "absolute inset-y-1 left-1 -z-10 w-(--bar-item) translate-x-(--bar-place) rounded-full bg-sidebar-selected [transition:translate_400ms_cubic-bezier(0.22,1,0.36,1),width_400ms_cubic-bezier(0.22,1,0.36,1),scale_200ms_cubic-bezier(0.22,1,0.36,1)] group-data-small/nav:w-(--bar-circle) group-data-small/nav:translate-x-0",
        !reduceMotion && "group-has-[a[aria-current]:active]/bar:scale-96",
      )}
      style={placed(index)}
    />
  );
}

/**
 * 帯の中の、項目1つの場所。
 * 帯が縮むと、`stays` の項目は丸の真ん中へ移り、ほかの項目は、その場で先に消える。動かすと、残る項目に重なって見えるため。
 */
function BarItem({
  place,
  stays,
  children,
}: {
  place: number;
  stays: boolean;
  children: ReactNode;
}) {
  return (
    <li
      className={cn(
        "w-(--bar-item) shrink-0",
        stays
          ? "transition-[translate] group-data-small/nav:-translate-x-[calc(var(--bar-place)+(var(--bar-item)-var(--bar-circle))/2)]"
          : "transition-[opacity,visibility] group-data-small/nav:invisible group-data-small/nav:opacity-0",
        BAR_SHRINK_MOTION,
        // 戻るときは、帯が広がり始めてから出す。
        !stays &&
          "delay-60 duration-180 group-data-small/nav:delay-0 group-data-small/nav:duration-90",
      )}
      style={placed(place)}
    >
      {children}
    </li>
  );
}

/**
 * 画面へ移る項目。帯が縮んでいる間は、押すと帯を開き、画面は移らない(`opens`)。
 * `isActive` は、描いている画面の項目か。`isLit` は、選ばれた色にするかで、移り先を待つ間は、移り先の項目になる。
 * `readsAhead` の行き先は、触れたときに読み始める(`intentPreload`)。
 */
function BarLink({
  to,
  icon: Icon,
  label,
  readsAhead = false,
  isActive,
  isLit,
  opens,
  onClick,
}: {
  to: "/" | "/stats" | "/menu";
  icon: LucideIcon;
  label: string;
  readsAhead?: boolean;
  isActive: boolean;
  isLit: boolean;
  opens: boolean;
  onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const onPhone = useOnPhone();
  return (
    <MotionLink
      to={to}
      preload={intentPreload({ readsAhead, isActive, onPhone })}
      aria-current={isActive ? "page" : undefined}
      aria-expanded={opens ? false : undefined}
      onClick={onClick}
      className={cn(ITEM_CLASS, isLit && "font-semibold text-primary-text")}
      {...tapMotion(reduceMotion)}
    >
      <Icon
        className={cn(
          // 名前の行の高さ(10px)と間(2px)の半分だけ下げ、丸の真ん中に置く。
          "transition-[translate] group-data-small/nav:translate-y-1.5",
          BAR_SHRINK_MOTION,
        )}
      />
      <span className="transition-opacity duration-150 group-data-small/nav:opacity-0">
        {label}
      </span>
    </MotionLink>
  );
}

// 開いている画面が属する項目。どの項目の画面でもなければ undefined。
function shownScreen(path: string) {
  if (isWorkItemsPath(path)) return "workItems";
  if (belongsToStats(path)) return "stats";
  return isMenuPath(path) ? "menu" : undefined;
}

// 今の変更が画面に描かれた後に呼ぶ。`requestAnimationFrame` は描く前に呼ばれるので、その次まで待つ。
const afterPaint = (run: () => void) =>
  requestAnimationFrame(() => setTimeout(run));

/**
 * スマホの幅で、画面の下に浮かべる帯。サイドバーと、右下のアシスタントのボタンの代わりである。
 *
 * 帯には、「タスク」と「統計」と、ほかの画面への入口の「メニュー」(`MenuPage`)だけを置く。
 * どの画面にいても、その画面が属する項目を、選ばれた状態にする。
 * 本文を下へ流している間は、今いる画面の丸に縮む(`useBarShrink`)。どの項目の画面でもなければ、「メニュー」を残す。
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
  const path = useRouterState({
    select: (state) => drawnLocation(state).pathname,
  });
  const shown = shownScreen(path);
  // 印だけは、移り先を読み終える前に移す。読み終えて描くまで待つと、押してから遅れて動いて見えるため。
  const heading = useRouterState({
    select: (state) => shownScreen(state.location.pathname),
  });
  // 押した項目。印を先に描いてから、画面を移る。移り先を組み立てる間は、コマが描かれず、印も止まるため。
  const [pressed, setPressed] = useState<typeof heading>();
  const lit = pressed ?? heading;
  const router = useRouter();
  const { small, widen, onFocus } = useBarShrink(path);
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
  const placeOf = (screen: typeof lit) =>
    items.findIndex((item) => item.screen === screen);
  const index = placeOf(lit);
  // 縮んだ丸に残す項目は、描いている画面で決める。本文のリンクで移るときに、画面より先に替えないため。
  const kept = shown === undefined ? items.length - 1 : placeOf(shown);
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    widen();
  };
  const press =
    ({ screen, to, onClick }: (typeof items)[number]) =>
    (event: MouseEvent<HTMLAnchorElement>) => {
      onClick(event);
      if (event.defaultPrevented || !isPlainClick(event)) return;
      event.preventDefault();
      setPressed(screen);
      afterPaint(() => {
        void router.navigate({ to });
        // 移り始めたら、移り先の位置に任せる。待つ間に戻ったときに、印を取り残さないため。
        // 描くのを待つ間に別の項目を押していたら、その項目の印は消さない。
        setPressed((now) => (now === screen ? undefined : now));
      });
    };

  return (
    <nav
      aria-label="メイン"
      data-bottom-bar
      data-small={small || undefined}
      onFocus={onFocus}
      className={cn(
        "group/nav fixed inset-x-0 bottom-0 z-30 px-4 pb-(--bottom-bar-inset) md:hidden",
        // 帯の周りで本文が切れて見えないよう、下へ向かって地の色に溶かす。
        "before:pointer-events-none before:absolute before:inset-x-0 before:-top-4 before:bottom-0 before:-z-10 before:bg-linear-to-t before:from-background before:via-background/78 before:via-55% before:to-transparent",
      )}
    >
      <div className="@container mx-auto flex max-w-md items-end justify-between">
        <ul
          className={cn(
            FLOATING_SURFACE,
            // 質問のボタンと、間の 0.625rem を除いた幅。
            "group/bar relative isolate flex h-(--bottom-bar-height) w-[calc(100cqi-var(--bottom-bar-height)-0.625rem)] items-center gap-0.5 overflow-clip p-1",
            // 項目の幅。両端の余白(p-1)、項目の間(gap-0.5)、枠線(1px)を除いて、3つに分ける。
            "[--bar-item:calc((100cqi-var(--bottom-bar-height)-0.625rem-0.75rem-2px)/3)]",
            // 縮んだ帯の、余白と枠線の内側の幅。
            "[--bar-circle:calc(var(--bottom-bar-small)-0.5rem-2px)]",
            "*:[--bar-place:calc(var(--place)*(var(--bar-item)+0.125rem))]",
            "transition-[width,height] group-data-small/nav:size-(--bottom-bar-small)",
            BAR_SHRINK_MOTION,
          )}
        >
          {index >= 0 && (
            <SelectedGround index={index} reduceMotion={reduceMotion} />
          )}
          {items.map((item, place) => (
            <BarItem key={item.screen} place={place} stays={place === kept}>
              <BarLink
                {...item}
                isActive={shown === item.screen}
                isLit={lit === item.screen}
                opens={small}
                onClick={small ? open : press(item)}
              />
            </BarItem>
          ))}
        </ul>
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
            "transition-[width,height] group-data-small/nav:size-(--bottom-bar-small)",
            BAR_SHRINK_MOTION,
          )}
          {...tapMotion(reduceMotion)}
        >
          <MessageCircleIcon className="size-[22px] stroke-[1.9]" />
        </m.button>
      </div>
    </nav>
  );
}
