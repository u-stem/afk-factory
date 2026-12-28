import { createLink, useRouter, useRouterState } from "@tanstack/react-router";
import {
  BookOpenIcon,
  CalendarClockIcon,
  ChartColumnIcon,
  LightbulbIcon,
  ListTodoIcon,
  type LucideIcon,
  PlusIcon,
  RotateCwIcon,
  SearchIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { AnimatePresence, m, useIsPresent, type Variants } from "motion/react";
import {
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
} from "react";

import { BrandLabel } from "@/client/components/brand-label";
import { LogoMark } from "@/client/components/logo-mark";
import { ProductMark } from "@/client/components/product-mark";
import { Shortcut } from "@/client/components/shortcut";
import {
  SidebarCloseButton,
  SidebarLogoButton,
} from "@/client/components/sidebar-buttons";
import { SidebarLabel } from "@/client/components/sidebar-label";
import { SidebarTooltip } from "@/client/components/sidebar-tooltip";
import { ThemeToggle } from "@/client/components/theme-toggle";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/client/components/ui/sidebar";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { useIsOnRoute } from "@/client/hooks/use-is-on-route";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { isPlainClick } from "@/client/lib/click";
import { isReadingDocs } from "@/client/lib/docs-path";
import { staysOnList } from "@/client/lib/list-paths";
import { focusMainHeading, isFocusLost } from "@/client/lib/main-content";
import {
  EASE_OUT,
  MOTION_BUTTON_TRANSITION,
  ROW_PRESENCE,
  SELECTION_FADE,
  tapMotion,
} from "@/client/lib/motion";
import { subscribeNavigationStart } from "@/client/lib/navigation-start";
import { SCHEDULED_CHECKS_PATH } from "@/client/lib/scheduled-checks-path";
import {
  decideBrandFocus,
  decideDrawerCloseFocus,
} from "@/client/lib/sidebar-focus";
import { staysOnStats } from "@/client/lib/stats-path";
import { cn } from "@/client/lib/utils";
import { isWorkItemsPath } from "@/client/lib/work-items-path";

/** サイドバーに並べるプロダクト。サイドバーは機能を import できないので、受け取る形を自前で持つ。 */
type SidebarProduct = { readonly id: string; readonly name: string };

/** サイドバーに並べるプロダクトの一覧。`failed` は、一度も読めていないこと(読めた後の失敗では、最後に読めた一覧が来る)。 */
type SidebarProducts =
  | { readonly status: "loaded"; readonly items: readonly SidebarProduct[] }
  | { readonly status: "failed" };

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

/**
 * タブを持つ画面へ移るリンクの、押したときの扱い。すでにその画面のどれかのタブにいるときは、動かさない。
 *
 * その画面への行き先は、タブを決める前の根である。
 * 押して根へ移ると、開くタブが替わるか、同じタブへ置き換わって、履歴に同じ画面が重なるため。
 * 統計では、開いているタブと期間も失われる。
 * 別の画面へ移るのを待っている間に押したときは、動かして、その移動を取り消す。
 * 新しいタブで開くクリックなど、修飾キーつきは、ブラウザに任せる。
 *
 * @param stays 開いている画面(解決済み。読み込みが済んでいなければ undefined)と、移る先として待っている画面のパスから、動かさないかを決める関数。
 */
function useStayOn(
  stays: (resolved: string | undefined, target: string) => boolean,
) {
  // 読み込みの間は、開いている画面は解決済みの位置、移る先は今の位置になる。
  const { resolved, target } = useRouterState({
    select: (state) => ({
      resolved: state.resolvedLocation?.pathname,
      target: state.location.pathname,
    }),
    structuralSharing: true,
  });
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (isPlainClick(event) && stays(resolved, target)) {
      event.preventDefault();
    }
  };
}

/**
 * 一覧へ移るリンクの、押したときの扱い。すでにその一覧にいるときは、動かさない(`staysOnList`)。
 *
 * @param base 一覧の根のパス。全体の一覧は空、プロダクトのページは `/products/<ID>`。
 */
function useStayOnList(base: string) {
  return useStayOn((resolved, target) => staysOnList(resolved, target, base));
}

function Reveal({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <m.div variants={item} className={className}>
      {children}
    </m.div>
  );
}

// 地は、テーマに関係なく黒にする。favicon とアプリのアイコンに揃えるため。
// ダークではサイドバーの地と近い黒になるので、淡い縁で形を見せる。
function LogoTile({ invisible = false }: { invisible?: boolean }) {
  return (
    <span
      className={cn(
        "grid aspect-square size-8 shrink-0 place-items-center rounded-lg bg-[#0a0a0a] text-[#fafafa] shadow-sm ring-1 ring-white/15 ring-inset",
        invisible && "invisible",
      )}
    >
      <LogoMark className="size-8" />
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
 *
 * 動いているサーバーの版(`serverVersion`)は、アプリの名前の下の1行として、リンクの中身に入れる(`BrandLabel`)。
 * 行のどこを押してもホームへ移り、畳むときは名前と一緒に消える。
 *
 * @param serverVersion 版の文字(`serverVersionText`)。出すものがなければ null。
 */
function Brand({ serverVersion }: { serverVersion: string | null }) {
  const stayOnList = useStayOnList("");
  const { state, isMobile } = useSidebar();
  const reduceMotion = usePrefersReducedMotion();
  const collapsed = state === "collapsed" && !isMobile;
  const row = useRef<HTMLLIElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const logoButton = useRef<HTMLButtonElement>(null);
  // 直前のフォーカスの移動か押下が、この行の中だったか。
  // 開閉で要素が押せなくなると、フォーカスは focusin を起こさずに body へ落ちる。そのため、落ちた後も true のまま残る。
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

  // 行の要素は開閉で押せなくなるので、行にあったフォーカスを対になるボタンへ渡す。⌘B で開閉したときも同じ。
  // 押せなくなった要素からは、ブラウザが次の描画の前にフォーカスを外すので、この時点ではまだその要素にあることがある。
  useEffect(() => {
    const focus = decideBrandFocus({
      collapsed,
      focusWasInRow: focusWasInRow.current,
      focusLost: isFocusLost(document.activeElement),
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
          <MotionLink
            to="/"
            inert={collapsed}
            onClick={stayOnList}
            {...tapMotion(reduceMotion)}
          >
            <LogoTile invisible={collapsed} />
            <SidebarLabel>
              <BrandLabel serverVersion={serverVersion} />
            </SidebarLabel>
          </MotionLink>
        </SidebarMenuButton>
        <SidebarLogoButton ref={logoButton}>
          <LogoTile />
        </SidebarLogoButton>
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

// 部品の既定の選択色(灰色)を、アクセント色の淡い地と色付きのアイコンに替える。
// 地は SelectionBackdrop で描くので、ボタン自身の地は付けない。
const ACTIVE_ITEM_CLASS =
  "relative isolate data-[active=true]:bg-transparent data-[active=true]:font-semibold data-[active=true]:text-sidebar-foreground data-[active=true]:[&>svg]:text-primary-text";

/** 選ばれた瞬間だけふっと現れる地。色は CSS の値なので、アクセント色の切替では同じフレームで変わる。 */
function SelectionBackdrop({ active }: { active: boolean }) {
  return (
    <AnimatePresence initial={false}>
      {active && (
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
  onClick,
}: {
  to:
    "/" | "/docs" | "/proposals" | "/scheduled-checks" | "/settings" | "/stats";
  icon: LucideIcon;
  label: string;
  isActive: boolean;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarTooltip content={label}>
          <SidebarMenuButton
            asChild
            isActive={isActive}
            className={ACTIVE_ITEM_CLASS}
          >
            <MotionLink
              to={to}
              aria-current={isActive ? "page" : undefined}
              onClick={onClick}
              {...tapMotion(reduceMotion)}
            >
              <SelectionBackdrop active={isActive} />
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
  // 一覧と、履歴と、詳細のどのタブからも、一覧に属する画面として選ばれた状態にする。
  // `matchRoute` と同じく、読み込みの間は解決済みの位置を読む。移る先の読み込みを待つ間は、前の画面が出ているため。
  const pathname = useRouterState({
    select: (state) => (state.resolvedLocation ?? state.location).pathname,
  });
  const isActive = isWorkItemsPath(pathname);
  const stayOnList = useStayOnList("");

  return (
    <SidebarNavLink
      to="/"
      icon={ListTodoIcon}
      label="作業項目"
      isActive={isActive}
      onClick={stayOnList}
    />
  );
}

function StatsLink() {
  // 統計のどのタブでも、期間の問い合わせが付いても、選ばれた状態にする。
  const isActive = useIsOnRoute(
    (matchRoute) => matchRoute({ to: "/stats" }, { fuzzy: true }) !== false,
  );
  // 統計のどのタブにいても、押して根へ移らない。開いているタブと期間を、失わないため。
  const stayOnStats = useStayOn(staysOnStats);

  return (
    <SidebarNavLink
      to="/stats"
      icon={ChartColumnIcon}
      label="統計"
      isActive={isActive}
      onClick={stayOnStats}
    />
  );
}

function ProposalsLink() {
  const isActive = useIsOnRoute(
    (matchRoute) => matchRoute({ to: "/proposals" }) !== false,
  );

  return (
    <SidebarNavLink
      to="/proposals"
      icon={LightbulbIcon}
      label="改善案"
      isActive={isActive}
    />
  );
}

function ScheduledChecksLink() {
  const isActive = useIsOnRoute(
    (matchRoute) => matchRoute({ to: SCHEDULED_CHECKS_PATH }) !== false,
  );

  return (
    <SidebarNavLink
      to={SCHEDULED_CHECKS_PATH}
      icon={CalendarClockIcon}
      label="定期の確認"
      isActive={isActive}
    />
  );
}

function DocsLink() {
  const reading = useRouterState({
    select: (state) => isReadingDocs(state.matches),
  });
  // どのページを読んでいても、押して最初のページへ戻さない。
  // 別の画面へ移るのを待っている間に押したときは、動かして、その移動を取り消す(`useStayOn`)。
  const stayOnDocs = useStayOn(
    (resolved, target) => reading && resolved === target,
  );

  return (
    <SidebarNavLink
      to="/docs"
      icon={BookOpenIcon}
      label="ドキュメント"
      isActive={reading}
      onClick={stayOnDocs}
    />
  );
}

function SettingsLink() {
  // 設定のどのページでも、選ばれた状態にする。
  const isActive = useIsOnRoute(
    (matchRoute) => matchRoute({ to: "/settings" }, { fuzzy: true }) !== false,
  );

  return (
    <SidebarNavLink
      to="/settings"
      icon={SlidersHorizontalIcon}
      label="設定"
      isActive={isActive}
    />
  );
}

/** プロダクトの項目の中身。頭文字の印と名前で並べ、押すとそのプロダクトのページへ移る。<li> は、呼ぶ側の一覧が持つ。 */
function ProductLink({ product }: { product: SidebarProduct }) {
  // 設定の画面でも、そのプロダクトの場所にいるので、選ばれた状態にする。
  const isActive = useIsOnRoute(
    (matchRoute) =>
      matchRoute(
        { to: "/products/$id", params: { id: product.id } },
        { fuzzy: true },
      ) !== false,
  );
  const reduceMotion = usePrefersReducedMotion();
  // そのプロダクトの一覧のどのタブにいても、押して動かさない。設定の画面からは、プロダクトのページへ移る。
  const stayOnList = useStayOnList(`/products/${product.id}`);

  return (
    // 畳んだときは、印がアイコンになり、名前はツールチップで伝える。
    <SidebarTooltip content={product.name}>
      <SidebarMenuButton
        asChild
        isActive={isActive}
        className={ACTIVE_ITEM_CLASS}
      >
        {/* 戻したプロダクトへフォーカスを移す目印(use-delete-product.ts)。 */}
        <MotionLink
          to="/products/$id"
          params={{ id: product.id }}
          data-product-link={product.id}
          aria-current={isActive ? "page" : undefined}
          onClick={stayOnList}
          {...tapMotion(reduceMotion)}
        >
          <SelectionBackdrop active={isActive} />
          <ProductMark name={product.name} active={isActive} place="sidebar" />
          <SidebarLabel>{product.name}</SidebarLabel>
        </MotionLink>
      </SidebarMenuButton>
    </SidebarTooltip>
  );
}

/** サイドバーの控えめな操作の項目。畳んだときはアイコンだけになり、ツールチップで何をするかを伝える。 */
function SidebarActionItem({
  icon: Icon,
  label,
  tooltip,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  tooltip: string;
  onClick: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarTooltip content={tooltip}>
          <SidebarMenuButton asChild className="text-muted-foreground">
            <m.button
              type="button"
              onClick={onClick}
              {...tapMotion(reduceMotion)}
            >
              <Icon />
              <SidebarLabel>{label}</SidebarLabel>
            </m.button>
          </SidebarMenuButton>
        </SidebarTooltip>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/** 一覧を一度も読めなかったときの表示。押すと読み直す。 */
function ProductsLoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <>
      {/* 畳んだときは文を隠し、ボタンのツールチップで何を読み直すかを伝える。 */}
      {/* 隠し方は SidebarGroupLabel と同じ(余白と不透明度の遷移)。見えない間も上の項目に重なるので、押せないようにして、上の項目を押せるようにする。1行に収め、負の余白は行の箱(行の高さ 16px と pb-1 の 4px)と同じにして、下のボタンが動かないようにする。 */}
      <p className="truncate px-2 pb-1 text-xs text-muted-foreground transition-[margin,opacity] duration-200 ease-linear group-data-[collapsible=icon]:pointer-events-none group-data-[collapsible=icon]:-mt-5 group-data-[collapsible=icon]:opacity-0">
        読み込めませんでした
      </p>
      <SidebarActionItem
        icon={RotateCwIcon}
        label="再読み込み"
        tooltip="プロダクトを再読み込み"
        onClick={onRetry}
      />
    </>
  );
}

/**
 * 「プロダクト」の節で、状態に応じて出入りする部分。不透明度で出入りし、消えていく間は、読み上げと操作から外す。
 *
 * `folds` なら、高さごと伸び縮みして出入りする。高さは、一覧の項目と同じ動き(ROW_PRESENCE)で動かす。
 * 消えていく間は、縮む高さで中身を切る。伸びて入るときも切るなら、呼ぶ側が `className` で切る。
 */
function ProductsSectionPart({
  folds,
  className,
  children,
}: {
  folds: boolean;
  className?: string;
  children: ReactNode;
}) {
  const present = useIsPresent();
  const hidden = folds ? { opacity: 0, height: 0 } : { opacity: 0 };

  return (
    <m.div
      className={cn(className, !present && "overflow-hidden")}
      aria-hidden={present ? undefined : true}
      inert={!present}
      initial={hidden}
      animate={folds ? { opacity: 1, height: "auto" } : { opacity: 1 }}
      exit={hidden}
      transition={{ ...SELECTION_FADE, height: ROW_PRESENCE }}
    >
      {children}
    </m.div>
  );
}

/**
 * 「プロダクト」の節。各プロダクトを、作った順に並べる。
 *
 * 0件のときは、見出しの代わりに、控えめな「プロダクトを追加」の項目を1つだけ出す。
 * 足した項目と戻した項目は、高さが 0 から伸びて入り、消した項目は縮んで出ていく。
 */
function ProductsSection({
  products,
  onAddProduct,
  onRetry,
}: {
  products: SidebarProducts;
  onAddProduct: () => void;
  onRetry: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const { state, isMobile } = useSidebar();
  const items = products.status === "loaded" ? products.items : [];
  const empty = products.status === "loaded" && items.length === 0;
  // 見出しの行の2つの状態は、広げたサイドバーでは同じ高さ(h-8)なので、重ねて入れ替えれば下の項目は動かない。
  // アイコンだけに畳んだサイドバーでは、見出しは高さを持たない(SidebarGroupLabel の -mt-8)。
  // 高さを持つ「プロダクトを追加」の項目だけを伸び縮みさせ、入れ替わり終えたときに、下の項目が一度に動かないようにする。
  // 開閉しても、出入りの最中でなければ高さは動かない。
  const railCollapsed = state === "collapsed" && !isMobile;

  return (
    <SidebarGroup>
      {/* 0件と1件の間で、「プロダクトを追加」の項目と見出しを、同じ場所で不透明度で入れ替える。 */}
      {/* 下の一覧の項目が伸び縮みする間に、見出しの行だけが一瞬で替わって見えないようにするため。 */}
      {/* 外側の箱に position を付けない。＋(SidebarGroupAction)の位置は、SidebarGroup を基準にするため。 */}
      <div className="grid grid-cols-1">
        <AnimatePresence initial={false}>
          {empty ? (
            // 伸びて入るときも切るので、切ってもフォーカスの輪が欠けないよう、四方に輪の分だけはみ出させ、内側の余白で戻す。
            <ProductsSectionPart
              key="add"
              folds={railCollapsed}
              className="col-start-1 row-start-1 -m-0.5 overflow-hidden p-0.5"
            >
              <SidebarActionItem
                icon={PlusIcon}
                label="プロダクトを追加"
                tooltip="プロダクトを追加"
                onClick={onAddProduct}
              />
            </ProductsSectionPart>
          ) : (
            <ProductsSectionPart
              key="heading"
              folds={false}
              className="col-start-1 row-start-1"
            >
              {/* 畳む間は幅が縮むので、折り返さずに1行のまま消えるようにする。 */}
              <SidebarGroupLabel asChild className="whitespace-nowrap">
                <h2>プロダクト</h2>
              </SidebarGroupLabel>
              {/* 見出しの横の＋で意味が分かるので、ツールチップは付けない。 */}
              {/* 畳んだときは、部品の既定で隠れる。⌘K の「プロダクトを追加」は、いつでも使える。 */}
              <SidebarGroupAction asChild className={MOTION_BUTTON_TRANSITION}>
                <m.button
                  type="button"
                  aria-label="プロダクトを追加"
                  onClick={onAddProduct}
                  {...tapMotion(reduceMotion)}
                >
                  <PlusIcon />
                </m.button>
              </SidebarGroupAction>
            </ProductsSectionPart>
          )}
        </AnimatePresence>
      </div>
      {/* 一度も読めなかった表示は、読めたら高さごと縮んで消える。下の一覧が一度に上がらないようにするため。 */}
      {/* 広げたサイドバーでも縮める。ほかに、この高さを埋めるものがないため。 */}
      {/* 現れるのは最初の読み込みで失敗したときだけで、そのときは動かさない(initial={false})。 */}
      <AnimatePresence initial={false}>
        {products.status === "failed" && (
          <ProductsSectionPart key="failed" folds>
            <ProductsLoadFailed onRetry={onRetry} />
          </ProductsSectionPart>
        )}
      </AnimatePresence>
      {/* 1つの一覧にして、読み上げが「項目 N 件の一覧」と読めるようにする。間隔は、下の項目の余白(p-0.5 の上下)が受け持つ。 */}
      {/* 項目がないときも、最後の項目が消える動きのために一覧を残す。空の一覧は読み上げから外す。 */}
      <SidebarMenu
        className="gap-0"
        aria-hidden={items.length === 0 ? true : undefined}
      >
        {/* 最初からある項目は動かさず、あとから入った項目だけを動かす。0件から最初の項目が入るときも動かす。 */}
        {/* 一度も読めなかった状態から読めたときは作り直し、読めた項目を動かさない。 */}
        <AnimatePresence key={products.status} initial={false}>
          {items.map((product) => (
            // 高さを動かすので、外側の箱は中身を切る。SidebarMenuItem と同じ印と class を付ける。
            // 切ってもフォーカスの輪が欠けないよう、左右に輪の分だけはみ出させ、内側の余白で戻す。
            // 上下の余白の合計は、項目どうしの間隔(SidebarMenu の gap-1)と同じになる。
            <m.li
              key={product.id}
              data-slot="sidebar-menu-item"
              data-sidebar="menu-item"
              className="group/menu-item relative -mx-0.5 overflow-hidden"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={ROW_PRESENCE}
            >
              <div className="p-0.5">
                <ProductLink product={product} />
              </div>
            </m.li>
          ))}
        </AnimatePresence>
      </SidebarMenu>
    </SidebarGroup>
  );
}

/**
 * アプリのサイドバー。スマホの幅では、引き出しになる。
 *
 * プロダクトの一覧と、追加と読み直しの関数は、app が渡す。サイドバーは機能を import できないため。
 *
 * @param drawerTrigger 引き出しを開くボタン(本文の上端の帯の「サイドバーを開く」)。
 *   同じ画面のまま引き出しを閉じ終えたら、ここへフォーカスを戻す。
 * @param products ルートの loader が読んだ、生きているプロダクトの一覧。
 * @param awayRow フッターの先頭に置く、「離席する」の行。
 * @param autoRunSwitch フッターに置く、「自動進行」の入切の行。
 * @param serverVersion 上端の行に出す、動いているサーバーの版の文字(`serverVersionText`)。出すものがなければ null。
 * @param onAddProduct プロダクトを追加するダイアログを開く関数。
 * @param onRetryProducts 一覧を一度も読めなかったときに、読み直す関数。
 */
export function AppSidebar({
  drawerTrigger,
  products,
  awayRow,
  autoRunSwitch,
  serverVersion,
  onAddProduct,
  onRetryProducts,
}: {
  drawerTrigger: RefObject<HTMLButtonElement | null>;
  products: SidebarProducts;
  awayRow: ReactNode;
  autoRunSwitch: ReactNode;
  serverVersion: string | null;
  onAddProduct: () => void;
  onRetryProducts: () => void;
}) {
  const { openMobile, setOpenMobile } = useSidebar();
  const router = useRouter();
  // 引き出しを開いたときのパス。閉じ終えたときのパスと比べ、画面を移ったせいで閉じたかを見分ける。
  const openedPath = useRef("");

  // スマホの幅で、引き出しを開いたまま別の画面へ移ったら、引き出しを閉じる(引き出しの項目、パレット、ブラウザの「戻る」)。
  // 開いたままだと、移った先の画面を覆うため。
  // パスが変わらない移動(保存の後の読み直しなど)では閉じない。
  useEffect(() => {
    if (!openMobile) return;
    openedPath.current = window.location.pathname;
    return subscribeNavigationStart(router, (event) => {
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
            <Brand serverVersion={serverVersion} />
          </Reveal>
          <Reveal>
            <CommandPaletteButton />
          </Reveal>
        </SidebarHeader>
        <SidebarContent>
          {/* 「作業項目」「統計」「改善案」「定期の確認」は、項目どうしの間隔(SidebarMenu の gap-1)と同じ間隔で並べる。 */}
          <SidebarGroup className="gap-1">
            <Reveal>
              <WorkItemsLink />
            </Reveal>
            <Reveal>
              <StatsLink />
            </Reveal>
            <Reveal>
              <ProposalsLink />
            </Reveal>
            <Reveal>
              <ScheduledChecksLink />
            </Reveal>
          </SidebarGroup>
          {/* 起動時の順々の現れでは、節ごと1段で現れる。 */}
          {/* 項目ごとの出入り(AnimatePresence initial={false})の内側では、起動時の現れが止まるため。 */}
          <Reveal>
            <ProductsSection
              products={products}
              onAddProduct={onAddProduct}
              onRetry={onRetryProducts}
            />
          </Reveal>
        </SidebarContent>
        <SidebarFooter>
          <Reveal>{awayRow}</Reveal>
          {/* ファクトリーを読めていないときは中身が空になる。空の間は、フッターの間隔も取らない。 */}
          <Reveal className="empty:hidden">{autoRunSwitch}</Reveal>
          <Reveal>
            <DocsLink />
          </Reveal>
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
