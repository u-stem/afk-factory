import { createLink, useMatchRoute, useRouter } from "@tanstack/react-router";
import {
  ListTodoIcon,
  type LucideIcon,
  SearchIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { AnimatePresence, m, type Variants } from "motion/react";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";

import { LogoMark } from "@/client/components/logo-mark";
import { Shortcut } from "@/client/components/shortcut";
import { SidebarLabel } from "@/client/components/sidebar-label";
import {
  SidebarCloseButton,
  SidebarLogoButton,
} from "@/client/components/sidebar-toggle";
import { SidebarTooltip } from "@/client/components/sidebar-tooltip";
import { ThemeToggle } from "@/client/components/theme-toggle";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/client/components/ui/sidebar";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { focusMainHeading } from "@/client/lib/main-content";
import { EASE_OUT, SELECTION_FADE, tapMotion } from "@/client/lib/motion";
import {
  decideBrandFocus,
  decideDrawerCloseFocus,
} from "@/client/lib/sidebar-focus";
import { cn } from "@/client/lib/utils";

const container: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.08, delayChildren: 0.05 } },
};

const item: Variants = {
  hidden: { opacity: 0, x: -12 },
  visible: { opacity: 1, x: 0, transition: { duration: 0.45, ease: EASE_OUT } },
};

// 押下の反応を付けるため、TanStack の Link を motion の要素で作る。
const MotionLink = createLink(m.a);

function Reveal({ children }: { children: ReactNode }) {
  return <m.div variants={item}>{children}</m.div>;
}

function LogoTile({ invisible = false }: { invisible?: boolean }) {
  return (
    <span
      className={cn(
        "grid aspect-square size-8 shrink-0 place-items-center rounded-lg bg-sidebar-foreground text-sidebar shadow-sm",
        invisible && "invisible",
      )}
    >
      <LogoMark className="size-5" />
    </span>
  );
}

/**
 * サイドバーの上端の行。ロゴとアプリの名前、開閉のボタンを置く。
 *
 * ロゴは、開いても畳んでも同じ位置に描く。行の高さを固定し、ロゴの左と上下に、開閉で変わる余白を置かない。
 * 左端に余白がないので、ホームへのリンクには、重なったときの地を付けない(地の左端がロゴの端に張り付くため)。
 * 畳んだときは、リンクを押せなくし(`inert`)、同じ位置にロゴの「開く」ボタンを重ねる。
 * リンクを外さないのは、アプリの名前を、ほかの項目の文字と同じ動きで消すため。
 * そのときリンクのロゴは見えなくし、ロゴを1つだけにする。「開く」のアイコンに替えたときに、下のロゴが透けないようにするため。
 */
function Brand() {
  const { state, isMobile } = useSidebar();
  const reduceMotion = usePrefersReducedMotion();
  const collapsed = state === "collapsed" && !isMobile;
  const row = useRef<HTMLLIElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const logoButton = useRef<HTMLButtonElement>(null);
  // 直前のフォーカスの移動か押下が、この行の中だったか。
  // 開閉で要素が押せなくなるか外れると、フォーカスは focusin を起こさずに body へ落ちる。そのため、落ちた後も true のまま残る。
  const focusWasInRow = useRef(false);

  useEffect(() => {
    const track = (event: Event) => {
      focusWasInRow.current =
        event.target instanceof Node &&
        (row.current?.contains(event.target) ?? false);
    };
    document.addEventListener("focusin", track, true);
    document.addEventListener("pointerdown", track, true);
    return () => {
      document.removeEventListener("focusin", track, true);
      document.removeEventListener("pointerdown", track, true);
    };
  }, []);

  // 行の要素は開閉で押せなくなるか外れるので、行にあったフォーカスを対になるボタンへ渡す。⌘B で開閉したときも同じ。
  // 押せなくなった要素からは、ブラウザが次の描画の前にフォーカスを外すので、この時点ではまだその要素にあることがある。
  useEffect(() => {
    const active = document.activeElement;
    const focus = decideBrandFocus({
      collapsed,
      focusWasInRow: focusWasInRow.current,
      focusLost:
        active === null ||
        active === document.body ||
        !active.isConnected ||
        active.closest("[inert]") !== null,
    });
    if (focus === "keep") return;
    (focus === "logo" ? logoButton : closeButton).current?.focus();
  }, [collapsed]);

  return (
    <SidebarMenu>
      <SidebarMenuItem ref={row} className="flex h-12 items-center">
        <SidebarMenuButton
          size="lg"
          asChild
          className="p-0 pr-10 hover:bg-transparent active:bg-transparent"
        >
          <MotionLink to="/" inert={collapsed} {...tapMotion(reduceMotion)}>
            <LogoTile invisible={collapsed} />
            <SidebarLabel>
              <span className="font-semibold tracking-tight">AFK Factory</span>
            </SidebarLabel>
          </MotionLink>
        </SidebarMenuButton>
        {collapsed && (
          <SidebarLogoButton ref={logoButton}>
            <LogoTile />
          </SidebarLogoButton>
        )}
        <SidebarCloseButton ref={closeButton} />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function CommandPaletteButton() {
  const { setOpen } = useCommandPalette();
  const reduceMotion = usePrefersReducedMotion();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        {/* 畳んだときのツールチップでも、ショートカットを一緒に知らせる。 */}
        <SidebarTooltip
          content={
            <span className="flex items-center gap-2">
              検索と操作
              <Shortcut letter="k" />
            </span>
          }
        >
          <SidebarMenuButton asChild className="text-muted-foreground">
            <m.button
              type="button"
              onClick={() => setOpen(true)}
              {...tapMotion(reduceMotion)}
            >
              <SearchIcon />
              <SidebarLabel>検索と操作</SidebarLabel>
              <Shortcut
                letter="k"
                className="ml-auto group-data-[collapsible=icon]:hidden"
              />
            </m.button>
          </SidebarMenuButton>
        </SidebarTooltip>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/**
 * サイドバーの移動先の項目。選ばれているときは、アクセント色の淡い地と色付きのアイコンを出す。
 */
function SidebarNavLink({
  to,
  icon: Icon,
  label,
  isActive,
}: {
  to: "/" | "/settings";
  icon: LucideIcon;
  label: string;
  isActive: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarTooltip content={label}>
          <SidebarMenuButton
            asChild
            isActive={isActive}
            // 部品の既定の選択色(灰色)を、アクセント色の淡い地と色付きのアイコンに替える。
            // 地は下の要素で描くので、ボタン自身の地は付けない。
            className="relative isolate data-[active=true]:bg-transparent data-[active=true]:font-semibold data-[active=true]:text-sidebar-foreground data-[active=true]:[&>svg]:text-primary-text"
          >
            <MotionLink
              to={to}
              aria-current={isActive ? "page" : undefined}
              {...tapMotion(reduceMotion)}
            >
              {/* 選ばれた瞬間だけふっと現れる地。色は CSS の値なので、アクセント色の切替では同じフレームで変わる。 */}
              <AnimatePresence initial={false}>
                {isActive && (
                  <m.span
                    aria-hidden="true"
                    className="absolute inset-0 -z-10 rounded-md bg-sidebar-selected"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={SELECTION_FADE}
                  />
                )}
              </AnimatePresence>
              <Icon />
              <SidebarLabel>{label}</SidebarLabel>
            </MotionLink>
          </SidebarMenuButton>
        </SidebarTooltip>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function WorkItemsLink() {
  const matchRoute = useMatchRoute();
  // 詳細からも、一覧に属する画面として選ばれた状態にする。
  const isActive = Boolean(
    matchRoute({ to: "/" }) || matchRoute({ to: "/items/$id" }),
  );

  return (
    <SidebarNavLink
      to="/"
      icon={ListTodoIcon}
      label="作業項目"
      isActive={isActive}
    />
  );
}

function SettingsLink() {
  const matchRoute = useMatchRoute();
  const isActive = Boolean(matchRoute({ to: "/settings" }));

  return (
    <SidebarNavLink
      to="/settings"
      icon={SlidersHorizontalIcon}
      label="設定"
      isActive={isActive}
    />
  );
}

/**
 * アプリのサイドバー。スマホの幅では、引き出しになる。
 *
 * @param drawerTrigger 引き出しを開くボタン(本文の上端の帯の「サイドバーを開く」)。
 *   同じ画面のまま引き出しを閉じ終えたら、ここへフォーカスを戻す。
 */
export function AppSidebar({
  drawerTrigger,
}: {
  drawerTrigger: RefObject<HTMLButtonElement | null>;
}) {
  const { openMobile, setOpenMobile } = useSidebar();
  const router = useRouter();
  // 引き出しを開いたときのパス。閉じ終えたときのパスと比べ、画面を移ったせいで閉じたかを見分ける。
  const openedPath = useRef("");

  // スマホの幅で、引き出しの項目から別の画面へ移ったら、引き出しを閉じる。開いたままだと、移った先の画面を覆うため。
  // パスが変わらない移動(保存の後の読み直しなど)では閉じない。
  useEffect(() => {
    if (!openMobile) return;
    openedPath.current = window.location.pathname;
    return router.subscribe("onBeforeNavigate", (event) => {
      if (event.pathChanged) setOpenMobile(false);
    });
  }, [openMobile, router, setOpenMobile]);

  // 引き出しは DialogTrigger から開かないので、Radix は閉じた後のフォーカスを戻さない。代わりに移す。
  // Radix がこれを呼ぶのは、閉じる動きが終わり、引き出しの外の aria-hidden を外した後である。
  // 動きの途中で移すと、まだ aria-hidden の帯にあるボタンは読み上げられないため、ここで移す。
  const returnFocusAfterDrawer = (event: Event) => {
    event.preventDefault();
    const trigger = drawerTrigger.current;
    const focus = decideDrawerCloseFocus({
      openedPath: openedPath.current,
      closedPath: window.location.pathname,
      openButtonShown: trigger?.checkVisibility() ?? false,
    });
    if (focus === "open-button") trigger?.focus();
    if (focus === "heading") focusMainHeading();
  };

  return (
    <Sidebar
      variant="inset"
      collapsible="icon"
      onCloseAutoFocus={returnFocusAfterDrawer}
    >
      <m.nav
        aria-label="メイン"
        className="flex h-full flex-col"
        variants={container}
        initial="hidden"
        animate="visible"
      >
        <SidebarHeader>
          <Reveal>
            <Brand />
          </Reveal>
          <Reveal>
            <CommandPaletteButton />
          </Reveal>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <Reveal>
              <WorkItemsLink />
            </Reveal>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter>
          <Reveal>
            <SettingsLink />
          </Reveal>
          <Reveal>
            <ThemeToggle />
          </Reveal>
        </SidebarFooter>
      </m.nav>
      <SidebarRail aria-label="サイドバーを開閉" title="サイドバーを開閉" />
    </Sidebar>
  );
}
