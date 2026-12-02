import { PanelLeftCloseIcon, PanelLeftOpenIcon } from "lucide-react";
import { m, type Variants } from "motion/react";
import { type ReactNode, type Ref, useEffect, useRef } from "react";

import { Shortcut } from "@/client/components/shortcut";
import { SidebarTooltip } from "@/client/components/sidebar-tooltip";
import { Button } from "@/client/components/ui/button";
import { SidebarMenuButton, useSidebar } from "@/client/components/ui/sidebar";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { focusMainHeading } from "@/client/lib/main-content";
import {
  MOTION_BUTTON_TRANSITION,
  SELECTION_FADE,
  SIDEBAR_LABEL_TRANSITION,
  tapMotion,
} from "@/client/lib/motion";
import { decideDrawerCloseFocus } from "@/client/lib/sidebar-focus";
import { cn } from "@/client/lib/utils";

// ⌘B の動作そのものは、shadcn/ui のサイドバーが持っている。ツールチップでは知らせるだけ。
function ToggleHint({ label }: { label: string }) {
  return (
    <span className="flex items-center gap-2">
      {label}
      <Shortcut letter="b" />
    </span>
  );
}

/**
 * サイドバーの上端の行の右端に置く、サイドバーを閉じるボタン。スマホの幅では、引き出しを閉じる。
 *
 * 縁と一緒には動かさず、開いたときの位置に留める。縁と一緒に動くと、閉じる途中でロゴに重なるため。
 * 畳むと、縮む縁に隠されながら、項目の文字と同じ動きで消える。消え始めから押せず、フォーカスも受けない(`inert`)。
 * 開くと、広がる縁に現れながら、同じ動きで現れる。
 * 行に重ねた層で、行からはみ出した部分を切り抜く。行そのものは切り抜かない(ロゴのフォーカスの輪が切れるため)。
 */
export function SidebarCloseButton({ ref }: { ref: Ref<HTMLButtonElement> }) {
  const { state, isMobile, open, openMobile, toggleSidebar } = useSidebar();
  const reduceMotion = usePrefersReducedMotion();
  const hidden = state === "collapsed" && !isMobile;

  return (
    // 右端を行より 4px 外にして、止まっているときのフォーカスの輪(外側へ 3px)を切らない。
    <div className="pointer-events-none absolute inset-y-0 -right-1 left-0 overflow-hidden">
      <SidebarTooltip
        visibleWhen="expanded"
        content={<ToggleHint label="サイドバーを閉じる" />}
      >
        <Button
          asChild
          variant="ghost"
          size="icon-sm"
          className={cn(
            "pointer-events-auto absolute top-2 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
            // 開いたときの行の右端(行の幅は --sidebar-width から、枠と SidebarHeader の左右の余白 2rem を引いた幅)。
            // --sidebar-width は開閉で変わらないので、幅が動く間も位置は変わらない。
            // 引き出しは幅が動かず、--sidebar-width も引き出しの値になるので、行の右端に置く。
            isMobile ? "right-1" : "left-[calc(var(--sidebar-width)-4rem)]",
            MOTION_BUTTON_TRANSITION,
          )}
        >
          <m.button
            ref={ref}
            type="button"
            aria-label="サイドバーを閉じる"
            aria-expanded={isMobile ? openMobile : open}
            inert={hidden}
            initial={false}
            animate={{ opacity: hidden ? 0 : 1 }}
            transition={SIDEBAR_LABEL_TRANSITION}
            onClick={toggleSidebar}
            {...tapMotion(reduceMotion)}
          >
            <PanelLeftCloseIcon />
          </m.button>
        </Button>
      </SidebarTooltip>
    </div>
  );
}

// ロゴの絵と「開く」のアイコンを、不透明度で入れ替える。大きさは動かさない。
const LOGO: Variants = { rest: { opacity: 1 }, reveal: { opacity: 0 } };
const OPEN_ICON: Variants = { rest: { opacity: 0 }, reveal: { opacity: 1 } };

/**
 * 畳んだときに、ロゴの上に重ねて置く、サイドバーを開くボタン。`children` にロゴを渡す。
 *
 * 重なったときと、キーボードでフォーカスしたときだけ、ロゴを「開く」のアイコンに入れ替える。
 * 畳んだ状態でだけ描くので、開いた直後にマウスがロゴの上に残っていても、絵は替わらない。
 */
export function SidebarLogoButton({
  ref,
  children,
}: {
  ref: Ref<HTMLButtonElement>;
  children: ReactNode;
}) {
  const { setOpen } = useSidebar();
  const reduceMotion = usePrefersReducedMotion();

  return (
    <SidebarTooltip content={<ToggleHint label="サイドバーを開く" />}>
      <SidebarMenuButton asChild size="lg" className="absolute top-2 left-0">
        <m.button
          ref={ref}
          type="button"
          aria-label="サイドバーを開く"
          aria-expanded={false}
          initial="rest"
          animate="rest"
          whileHover="reveal"
          // motion の whileFocus は :focus-visible のときだけ効くので、マウスで押したときのフォーカスでは替えない。
          whileFocus="reveal"
          onClick={() => setOpen(true)}
          {...tapMotion(reduceMotion)}
        >
          <span className="grid size-8 shrink-0">
            <m.span
              variants={LOGO}
              transition={SELECTION_FADE}
              className="col-start-1 row-start-1 grid"
            >
              {children}
            </m.span>
            <m.span
              variants={OPEN_ICON}
              transition={SELECTION_FADE}
              className="col-start-1 row-start-1 grid place-items-center"
            >
              <PanelLeftOpenIcon className="size-4" />
            </m.span>
          </span>
        </m.button>
      </SidebarMenuButton>
    </SidebarTooltip>
  );
}

/**
 * スマホの幅で、本文の上端の帯の左に置く、サイドバー(引き出し)を開くボタン。
 *
 * 出すかどうかは、渡す `className` で決める(戻る先のない画面だけ)。指で押せるよう、44px 四方にする。
 * 引き出しを閉じたら、フォーカスをこのボタンへ戻す(移す先は `decideDrawerCloseFocus` が決める)。
 * 引き出しは `DialogTrigger` から開かないので、Radix は閉じた後のフォーカスを戻さないため。
 */
export function SidebarOpenButton({ className }: { className: string }) {
  const { openMobile, setOpenMobile } = useSidebar();
  const reduceMotion = usePrefersReducedMotion();
  const button = useRef<HTMLButtonElement>(null);
  // 引き出しを開いたときのパス。閉じたときに比べ、画面を移ったせいで閉じたかを見分ける。
  const openedPath = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (openMobile) {
      openedPath.current = window.location.pathname;
      return;
    }
    const opened = openedPath.current;
    // 最初の描画では、まだ開いていない。
    if (opened === undefined) return;
    openedPath.current = undefined;
    // 閉じる動きの間も引き出しは残るが、フォーカスの閉じ込めは閉じた時点で外れるので、ここで移せる。
    const focus = decideDrawerCloseFocus({
      openedPath: opened,
      closedPath: window.location.pathname,
      openButtonShown: button.current?.checkVisibility() ?? false,
    });
    if (focus === "open-button") button.current?.focus();
    if (focus === "heading") focusMainHeading();
  }, [openMobile]);

  return (
    <Button
      asChild
      variant="ghost"
      size="icon"
      className={cn(
        "size-11 text-muted-foreground hover:text-foreground",
        MOTION_BUTTON_TRANSITION,
        className,
      )}
    >
      <m.button
        ref={button}
        type="button"
        aria-label="サイドバーを開く"
        aria-expanded={openMobile}
        onClick={() => setOpenMobile(true)}
        {...tapMotion(reduceMotion)}
      >
        <PanelLeftOpenIcon />
      </m.button>
    </Button>
  );
}
