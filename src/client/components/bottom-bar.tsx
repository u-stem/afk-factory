import { createLink, useRouterState } from "@tanstack/react-router";
import {
  LightbulbIcon,
  ListTodoIcon,
  type LucideIcon,
  MenuIcon,
  MessageCircleIcon,
  PlusIcon,
} from "lucide-react";
import { LayoutGroup, m } from "motion/react";
import { type MouseEvent, type Ref, useId } from "react";

import { useSidebar } from "@/client/components/ui/sidebar";
import { useIsOnRoute } from "@/client/hooks/use-is-on-route";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { useStayOn, useStayOnList } from "@/client/hooks/use-stay-on";
import { SELECTION_SLIDE, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import { isWorkItemsPath } from "@/client/lib/work-items-path";

// 押下の反応を付けるため、TanStack の Link を motion の要素で作る。
const MotionLink = createLink(m.a);

const ITEM_CLASS =
  "relative isolate flex h-12 w-full flex-col items-center justify-center gap-0.5 rounded-full text-[10px] leading-none font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&>svg]:size-[22px] [&>svg]:stroke-[1.9]";

const scrollToTop = (reduceMotion: boolean) =>
  window.scrollTo({ top: 0, behavior: reduceMotion ? "instant" : "smooth" });

/** 画面へ移る項目。選ばれている地は、選んだ項目へ滑って移る。 */
function BarLink({
  to,
  icon: Icon,
  label,
  isActive,
  onClick,
}: {
  to: "/" | "/proposals";
  icon: LucideIcon;
  label: string;
  isActive: boolean;
  onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <MotionLink
      to={to}
      aria-current={isActive ? "page" : undefined}
      onClick={onClick}
      className={cn(ITEM_CLASS, isActive && "font-semibold text-primary-text")}
      {...tapMotion(reduceMotion)}
    >
      {isActive && (
        <m.span
          layoutId="bottom-bar-selection"
          aria-hidden="true"
          transition={SELECTION_SLIDE}
          // 角の丸みは style に書く。className の値は、地の伸び縮みで歪む。
          style={{ borderRadius: 999 }}
          className="absolute inset-0 -z-10 bg-sidebar-selected"
        />
      )}
      <Icon />
      {label}
    </MotionLink>
  );
}

/** その場で何かを開く項目。`name` は読み上げの名前で、見える文字を含める。 */
function BarButton({
  ref,
  icon: Icon,
  label,
  name = label,
  expanded,
  onClick,
}: {
  ref?: Ref<HTMLButtonElement>;
  icon: LucideIcon;
  label: string;
  name?: string;
  expanded?: boolean;
  onClick: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <m.button
      ref={ref}
      type="button"
      aria-label={name}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      onClick={onClick}
      className={ITEM_CLASS}
      {...tapMotion(reduceMotion)}
    >
      <Icon />
      {label}
    </m.button>
  );
}

/**
 * スマホの幅で、画面の下に浮かべる帯。サイドバーと、右下のアシスタントのボタンの代わりである。
 *
 * よく使う2つの画面と、追加と、質問を、親指の届く所に置く。ほかは「メニュー」にまとめる(`AppSidebar`)。
 * 出すかどうかは CSS の幅だけで決める。スクリプトで決めると、開いた直後に一瞬遅れて出るため。
 * 高さと下の余白は、`index.css` の `--bottom-bar-*` にある。本文の余白、トースト、決める操作の帯が、同じ値を使う。
 *
 * @param menuButton 「メニュー」のボタン。閉じたときに、ここへフォーカスを戻す。
 * @param askButton 「聞く」のボタン。閉じたときに、ここへフォーカスを戻す。
 * @param asking アシスタントの枠を開いているか。枠が下から全幅で出て帯を覆うので、開いている間は帯を見えなくする。
 * @param onAdd 作業項目の追加を開く関数。
 * @param onAsk アシスタントを開く関数。
 */
export function BottomBar({
  menuButton,
  askButton,
  asking,
  onAdd,
  onAsk,
}: {
  menuButton: Ref<HTMLButtonElement>;
  askButton: Ref<HTMLButtonElement>;
  asking: boolean;
  onAdd: () => void;
  onAsk: () => void;
}) {
  const { openMobile, setOpenMobile } = useSidebar();
  const reduceMotion = usePrefersReducedMotion();
  const layoutGroupId = useId();
  // 移る先の読み込みを待つ間は、前の画面が出ているので、解決済みの位置を読む。
  const onWorkItems = useRouterState({
    select: (state) =>
      isWorkItemsPath((state.resolvedLocation ?? state.location).pathname),
  });
  const onProposals = useIsOnRoute(
    (matchRoute) => matchRoute({ to: "/proposals" }) !== false,
  );
  const toTop = () => scrollToTop(reduceMotion);
  const stayOnList = useStayOnList("", toTop);
  const stayOnProposals = useStayOn(
    (resolved, target) => onProposals && resolved === target,
    toTop,
  );

  return (
    <LayoutGroup id={layoutGroupId}>
      <nav
        aria-label="メイン"
        data-bottom-bar
        className={cn(
          "pointer-events-none fixed inset-x-0 bottom-0 z-30 px-4 pb-(--bottom-bar-inset) md:hidden",
          // 帯の周りで本文が切れて見えないよう、下へ向かって地の色に溶かす。
          "before:absolute before:inset-x-0 before:-top-4 before:bottom-0 before:-z-10 before:bg-linear-to-t before:from-background before:to-transparent",
          asking && "invisible",
        )}
      >
        <ul className="pointer-events-auto mx-auto flex h-(--bottom-bar-height) max-w-md items-center gap-0.5 rounded-full border border-border bg-popover/80 p-1 shadow-lg backdrop-blur-xl backdrop-saturate-150 *:min-w-0 *:flex-1">
          <li>
            <BarLink
              to="/"
              icon={ListTodoIcon}
              label="作業項目"
              isActive={onWorkItems}
              onClick={stayOnList}
            />
          </li>
          <li>
            <BarLink
              to="/proposals"
              icon={LightbulbIcon}
              label="改善案"
              isActive={onProposals}
              onClick={stayOnProposals}
            />
          </li>
          <li>
            <BarButton
              icon={PlusIcon}
              label="追加"
              name="項目を追加"
              onClick={onAdd}
            />
          </li>
          <li>
            <BarButton
              ref={askButton}
              icon={MessageCircleIcon}
              label="聞く"
              name="アシスタントに聞く"
              expanded={asking}
              onClick={onAsk}
            />
          </li>
          <li>
            <BarButton
              ref={menuButton}
              icon={MenuIcon}
              label="メニュー"
              expanded={openMobile}
              onClick={() => setOpenMobile(true)}
            />
          </li>
        </ul>
      </nav>
    </LayoutGroup>
  );
}
