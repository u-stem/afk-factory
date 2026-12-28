import {
  getRouteApi,
  Outlet,
  useMatch,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";

import { AwayLayer } from "@/client/app/away-layer";
import {
  searchPaletteDocs,
  searchPaletteWorkItems,
} from "@/client/app/palette-search";
import type { router as appRouter } from "@/client/app/router";
import { ShellSwitchesProvider } from "@/client/app/shell-switches";
import { AppSidebar } from "@/client/components/app-sidebar";
import { BottomBar } from "@/client/components/bottom-bar";
import { CommandPalette } from "@/client/components/command-palette";
import {
  HeaderBar,
  HeaderSlot,
  HeaderSlotProvider,
  PinnedFrame,
} from "@/client/components/header-slot";
import { PageCommandsProvider } from "@/client/components/page-commands";
import { useOnPhone } from "@/client/components/phone-mode";
import { Toaster } from "@/client/components/toaster";
import { SidebarInset, SidebarProvider } from "@/client/components/ui/sidebar";
import { Assistant } from "@/client/features/assistant/components/assistant";
import { useAssistantPanel } from "@/client/features/assistant/hooks/use-assistant-panel";
import { AwayRow } from "@/client/features/away/components/away-row";
import { useAway } from "@/client/features/away/hooks/use-away";
import { docLinkLabel } from "@/client/features/docs/lib/doc-pages";
import {
  fetchFactory,
  reportScreenUse,
} from "@/client/features/factory/api/factory-api";
import { AutoRunSwitch } from "@/client/features/factory/components/auto-run-switch";
import { FactoryNotice } from "@/client/features/factory/components/factory-notice";
import { useFactorySwitch } from "@/client/features/factory/hooks/use-factory-switch";
import { useGithubSync } from "@/client/features/factory/hooks/use-github-sync";
import { livePollingInterval } from "@/client/features/factory/lib/live-polling";
import { isOverUsageThreshold } from "@/client/features/factory/lib/usage";
import { useOfferHandover } from "@/client/features/phones/hooks/use-offer-handover";
import { useCheckPhoneNotifications } from "@/client/features/phones/hooks/use-phone-notifications";
import { AddProductDialog } from "@/client/features/products/components/add-product-dialog";
import { useAddProductDialog } from "@/client/features/products/hooks/use-add-product-dialog";
import { useRetitleProductScreens } from "@/client/features/products/hooks/use-retitle-product-screens";
import { loadedItems } from "@/client/features/products/lib/product-list";
import {
  AddWorkItemDialog,
  SeededAddWorkItemDialog,
} from "@/client/features/work-items/components/add-work-item-dialog";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import { useTrackPreviousScreens } from "@/client/hooks/use-back-target";
import { useFocusOnNavigation } from "@/client/hooks/use-focus-on-navigation";
import { useLivePolling } from "@/client/hooks/use-live-polling";
import { useMediaQuery } from "@/client/hooks/use-media-query";
import { useNewPhoneToast } from "@/client/hooks/use-new-phone-toast";
import { useNotifications } from "@/client/hooks/use-notifications";
import {
  type ServerProbe,
  useOutdatedScreen,
} from "@/client/hooks/use-outdated-screen";
import { useScreenActivity } from "@/client/hooks/use-screen-activity";
import { useScreenPresence } from "@/client/hooks/use-screen-presence";
import { useSeededAddDialog } from "@/client/hooks/use-seeded-add-dialog";
import { useStaleData } from "@/client/hooks/use-stale-data";
import { isOnScreen } from "@/client/lib/arrival-focus";
import { liveDestination } from "@/client/lib/audit-item-destination";
import { awayPresence } from "@/client/lib/away-presence";
import { isPlainClick } from "@/client/lib/click";
import { listPath } from "@/client/lib/list-paths";
import {
  focusMainHeadingIfLost,
  MAIN_CONTENT_ID,
} from "@/client/lib/main-content";
import { subscribeNavigationStart } from "@/client/lib/navigation-start";
import { productPageId } from "@/client/lib/product-page";
import { assetUrls } from "@/client/lib/served-assets";
import { readSidebarOpen } from "@/client/lib/sidebar-state";
import {
  ROOM_BESIDE_PANEL_QUERY,
  toastPlaceOf,
} from "@/client/lib/toast-place";
import { serverVersionText } from "@/shared/version-text";

// ルートの loader が読む、プロダクトの一覧とファクトリーの状態を引く口。
// router.tsx が AppShell を import しているので、ここから rootRoute を import すると循環になる。ID で引く。
const rootApi = getRouteApi("__root__");

// サーバーの版を確かめる。コミットと、サーバーが今配っている HTML が指す資産の URL を、別々に読む。
// どちらも loader を通さないので、失敗しても、ファクトリーの知らせは出ない。分からなかったほうは null にして、もう一方だけを使う。
// HTML は、キャッシュに頼らず、毎回サーバーから読む。
async function probeServer(): Promise<ServerProbe> {
  const [commit, assets] = await Promise.all([
    fetchFactory().then(
      (factory) => factory.version.commit,
      () => null,
    ),
    fetch("/", { cache: "no-store" }).then(
      async (response) =>
        response.ok
          ? assetUrls(
              new DOMParser().parseFromString(
                await response.text(),
                "text/html",
              ),
            )
          : null,
      () => null,
    ),
  ]);
  return { commit, assets };
}

// 開いている詳細のタスクが、マージの後に残った元の Issue を閉じている途中か。詳細のどのタブでも同じ。
function useIssueClosing(): boolean {
  return (
    useMatch<typeof appRouter, "/items/$id", true, false, boolean>({
      from: "/items/$id",
      shouldThrow: false,
      select: (match) =>
        match.loaderData?.item.issueLeftover?.state === "closing",
    }) ?? false
  );
}

/** どの画面にも共通する枠。画面を移っても作り直さない。 */
export function AppShell() {
  const pathname = useRouterState({
    select: (state) => state.resolvedLocation?.pathname,
  });
  // 画面を移ったときだけ、移った先の画面へフォーカスを移す(移す先は useFocusOnNavigation が決める)。
  const historyIndex = useRouterState({
    select: (state) => state.resolvedLocation?.state.__TSR_index,
  });
  useFocusOnNavigation(pathname, historyIndex);
  // 画面を移るたびに、移る先の履歴の項目へ、直前の画面を結び付ける(「戻る」の行き先と名前)。
  useTrackPreviousScreens();
  const navigate = useNavigate();
  const { setOpen: setAddDialogOpen } = useAddWorkItemDialog();
  const { setOpen: setSeededAddDialogOpen } = useSeededAddDialog();
  const { setOpen: setAddProductOpen } = useAddProductDialog();
  const router = useRouter();
  // スマホの幅で、下の帯の隣にあるボタン。アシスタントを閉じたときに、フォーカスを戻す。
  const askButton = useRef<HTMLButtonElement>(null);
  // 型の引数を省くと any に崩れる(理由は router.tsx の冒頭)。
  const { products, factory, setups } =
    rootApi.useLoaderData<typeof appRouter>();
  // 名前を変えたプロダクトの画面を、「戻る」が古い名前で指さないようにする。
  useRetitleProductScreens(loadedItems(products));
  // 離席の状態と、離席を始める操作。サイドバーの行、⌘K、離席中の幕で共有する。
  // 人が画面を使っている様子。古い画面の読み込み直しと、離席から戻った後の行き先が、同じ見張りを使う。
  const readActivity = useScreenActivity();
  const away = useAway(factory, readActivity);
  // 離席中の幕が出ている間は、タブの名前も「離席中」にする。幕の後ろで画面が移っても、変わらない。
  const awayOpen = away.view !== null;
  // 右下のアシスタントの枠の開閉。サイドバーの外の ⌘K からも開く。
  const assistant = useAssistantPanel();
  // 読み込み直すと失うものがアシスタントにある間は、保存していない入力と同じに扱う(`losesOnReload`)。
  const assistantBusy = useRef(false);
  const readReloadActivity = useCallback(() => {
    const activity = readActivity();
    return assistantBusy.current ? { ...activity, dirty: true } : activity;
  }, [readActivity]);
  const roomBesidePanel = useMediaQuery(ROOM_BESIDE_PANEL_QUERY);
  useEffect(() => {
    awayPresence.set(awayOpen);
  }, [awayOpen]);
  // 離席中かは、サーバーの状態で決める。戻る操作の間(幕は出たまま)は、戻ると決めたので、離席中に数えない。
  const awayNow = factory !== null && factory.away !== null;
  // スマホの入口が断る操作は、スマホに出さない。
  const onPhone = useOnPhone();
  const macOnly = <Value,>(value: Value) => (onPhone ? undefined : value);
  // ファクトリーの状態を読めるまでは、入切の今の値が分からない。分からないものを、切とは見せない。
  const onceRead = <Value,>(value: Value) =>
    factory === null ? undefined : value;
  // 通知の入切。設定の画面のスイッチと ⌘K で共有する。通知の API がないブラウザでは undefined。
  // スマホの通知は、Mac のサーバーが送る。入切は、スマホの設定の画面だけに置く(`usePhoneNotifications`)。
  const attention = factory?.attention;
  const notifications = macOnly(
    useNotifications(attention, { away: awayNow, onPhone }),
  );
  useCheckPhoneNotifications(onPhone);
  useOfferHandover(onPhone);
  useNewPhoneToast(attention);
  const issueClosing = useIssueClosing();
  const stale = useStaleData();
  // 作業が進んでいる間は、画面の外で変わる状態を読み直す。間隔は、進んでいる作業の種類で決まる。
  // タブが見える状態に戻ったときは、読み直していなくても一度読み直す(MCP や CLI で足されたタスクを出すため)。
  // 通知が出る状態なら、タブが隠れている間も読み直す。隠れたタブこそ、通知が要るときのため。
  useLivePolling(
    livePollingInterval(factory, { issueClosing, stale }),
    () => router.invalidate(),
    notifications?.checked === true,
  );
  // 開いたままの画面が、動いているサーバーより古くなったら、知らせるか、自分で読み込み直す。
  // 離席中の幕が出ている間は、画面が古くなったことの知らせを隠す。自動の読み込み直しは、幕の間も働く。
  useOutdatedScreen(
    factory?.version.commit ?? null,
    probeServer,
    awayOpen,
    readReloadActivity,
  );
  // Mac の画面を使っている間に起きたことは、スマホに通知しない。
  useScreenPresence(reportScreenUse, { onPhone, away: awayNow });
  // 「自動進行」の入切。サイドバーの行と ⌘K で共有し、どちらから押しても見た目が同じになるようにする。
  const autoRun = useFactorySwitch(
    "autoRun",
    factory?.settings.autoRun ?? false,
    "自動進行を切り替えられませんでした。もう一度お試しください。",
  );
  // 「スリープの防止」の入切も、同じ理由でここで持つ。コマンドパレットと、設定の画面のスイッチで共有する。
  // 読めていないときの既定は、設定の既定(入)にする。
  const keepAwake = useFactorySwitch(
    "keepAwake",
    factory?.settings.keepAwake ?? true,
    "スリープの防止を切り替えられませんでした。もう一度お試しください。",
  );
  // 「Issue からの追加」の入切も、同じ理由でここで持つ。読めていないときの既定は、設定の既定(切)にする。
  const issueIntake = useFactorySwitch(
    "issueIntake",
    factory?.settings.issueIntake ?? false,
    "Issue からの追加を切り替えられませんでした。もう一度お試しください。",
  );
  // 「PR のレビュー」の入切も、同じ理由でここで持つ。読めていないときの既定は、設定の既定(切)にする。
  const pullRequestReview = useFactorySwitch(
    "pullRequestReview",
    factory?.settings.pullRequestReview ?? false,
    "PR のレビューを切り替えられませんでした。もう一度お試しください。",
  );
  // ラベルを付けた Issue と PR の同期。一覧の上の帯の「同期」と ⌘K で共有し、どちらから押しても、アイコンが回るようにする。
  const githubSync = useGithubSync(factory?.githubIntake, {
    issues: issueIntake.checked,
    pullRequests: pullRequestReview.checked,
  });
  // 開いているプロダクトの一覧か、履歴か、設定の画面のプロダクト。
  // `useMatchRoute` は使わない(理由は `useIsOnRoute` にある)。描いているマッチから読み、ID が変わったときだけ描き直す。
  const openProductId = useRouterState({
    select: ({ matches }) =>
      matches.find(
        (match) =>
          match.routeId === "/products/$id" ||
          match.routeId === "/products/$id/history" ||
          match.routeId === "/products/$id/settings",
      )?.params.id,
  });
  const pageProductId = productPageId(openProductId, loadedItems(products));
  // プロダクトのページの、一覧を開いているか。
  const onProductItems =
    pageProductId !== undefined &&
    pathname !== undefined &&
    isOnScreen(pathname, listPath("open", `/products/${pageProductId}`));

  // 画面の移動が始まったら、ダイアログを閉じる。戻るボタンやパレットの移動で、後ろの画面だけが変わらないようにするため。
  // `router.invalidate()` も同じ知らせを出すが、パスは変わらない。保存後の再読み込みで閉じないよう、パスが変わるときだけ閉じる。
  // href ではなくパスを見るのは、プレビューの脚注やページ内のリンク(#...)で、ハッシュだけが変わるときに閉じないため。
  useEffect(
    () =>
      subscribeNavigationStart(router, (event) => {
        if (!event.pathChanged) return;
        setAddDialogOpen(false);
        // 用意した入力から開いた追加のダイアログも、同じく閉じる。開いたままだと、別の画面の上に残るため。
        setSeededAddDialogOpen(false);
        setAddProductOpen(false);
      }),
    [router, setAddDialogOpen, setSeededAddDialogOpen, setAddProductOpen],
  );

  // 一覧では、そのまま開く。ほかの画面と履歴からは、追加した行が並ぶ一覧へ移ってから開く。閉じた後に、行が入ったことが後ろに見えるため。
  // プロダクトの履歴と設定の画面では、そのプロダクトの一覧で開く。そのプロダクトの場所から離れないため。
  // 開いているほかのダイアログは、開くときに場を譲る(use-shared-dialog.ts のダイアログの組)。
  const addWorkItem = () => {
    const open = () => setAddDialogOpen(true);
    if (pageProductId !== undefined) {
      if (onProductItems) {
        open();
        return;
      }
      void navigate({
        to: "/products/$id",
        params: { id: pageProductId },
      }).then(open);
      return;
    }
    if (pathname !== undefined && isOnScreen(pathname, listPath("open"))) {
      open();
      return;
    }
    void navigate({ to: "/" }).then(open);
  };

  // プロダクトは、どの画面でもその場で開く。作ったら、そのプロダクトの画面へ移るので、先に移る必要がない。
  const addProduct = () => setAddProductOpen(true);

  // 一度も読めなかった一覧を、読み直す。押したボタンは一覧に替わって消えるので、行き場を失ったフォーカスを見出しへ移す。
  const retryProducts = () => {
    void router
      .invalidate()
      .catch(() => undefined)
      .then(focusMainHeadingIfLost);
  };

  return (
    <>
      <a
        href={`#${MAIN_CONTENT_ID}`}
        // sr-only は余白を打ち消すので使わず、画面の上に隠しておく。
        className="fixed top-3 left-3 z-50 -translate-y-16 rounded-md bg-background px-3 py-2 text-sm font-medium text-foreground opacity-0 shadow-md ring-2 ring-ring outline-none transition focus:translate-y-0 focus:opacity-100"
        // URL のハッシュを変えずに、フォーカスだけを移す。
        // ハッシュが変わるとブラウザが履歴の項目を足し、その項目では「戻る」が直前の画面を見失って、上の階層を指すため。
        onClick={(event) => {
          if (event.defaultPrevented || !isPlainClick(event)) return;
          event.preventDefault();
          document.getElementById(MAIN_CONTENT_ID)?.focus();
        }}
      >
        本文へ移動
      </a>
      {/* 画面(`Page` の `commands`)とコマンドパレットの両方を包む。 */}
      <PageCommandsProvider>
        {/* 入切と操作を、設定と「メニュー」の画面へ渡す。 */}
        <ShellSwitchesProvider
          value={{
            keepAwake,
            issueIntake,
            pullRequestReview,
            notifications,
            githubSync,
            autoRun: onceRead(autoRun),
            startAway: away.start,
            addProduct: macOnly(addProduct),
            retryProducts,
          }}
        >
          <SidebarProvider
            defaultOpen={readSidebarOpen(document.cookie)}
            // 画面の端まで使う(index.html の `viewport-fit=cover`)ので、ノッチと時計の裏に、中身を入れない。下は、下の帯の余白が受け持つ。
            className="pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]"
          >
            <AppSidebar
              products={products}
              awayRow={<AwayRow onStart={away.start} />}
              autoRunSwitch={
                <AutoRunSwitch factory={factory} autoRun={autoRun} />
              }
              serverVersion={
                factory === null ? null : serverVersionText(factory.version)
              }
              onAddProduct={macOnly(addProduct)}
              onRetryProducts={retryProducts}
            />
            <SidebarInset
              // スキップリンクで移ったフォーカスを受け取るため。
              id={MAIN_CONTENT_ID}
              tabIndex={-1}
              // 下の余白は、右下のアシスタントのボタンとスマホの下の帯に、画面の一番下の内容が隠れないようにするためである。
              className="pb-[calc(2rem+var(--bottom-bar-space))] duration-500 ease-out outline-none animate-in fade-in slide-in-from-bottom-2 md:border md:border-border/60"
            >
              <PinnedFrame />
              {/* ファクトリーの知らせは、どの画面でも、上の帯の上に出す。帯と本文を、知らせの高さだけ押し下げる。 */}
              <FactoryNotice factory={factory} />
              {/* 画面は、帯の左端に「戻る」(`Page` の `back`)を、右端に操作(`Page` の `toolbar`)を置ける。 */}
              <HeaderSlotProvider>
                <HeaderBar>
                  <HeaderSlot side="start" />
                  <HeaderSlot side="end" />
                </HeaderBar>
                {/* 見出し(h1)は、各画面が1つずつ持つ。 */}
                <Outlet />
              </HeaderSlotProvider>
            </SidebarInset>
            <BottomBar
              askButton={askButton}
              asking={assistant.open}
              onAsk={assistant.show}
            />
            <CommandPalette
              onAddWorkItem={addWorkItem}
              onAddProduct={macOnly(addProduct)}
              onOpenAssistant={assistant.show}
              products={loadedItems(products)}
              onStartAway={away.start}
              onSyncGithub={githubSync.available ? githubSync.sync : undefined}
              onOpenLastAway={
                factory !== null && factory.hasLastAway
                  ? () => navigate({ to: "/welcome-back" })
                  : undefined
              }
              autoRun={onceRead(autoRun)}
              issueIntake={onceRead(macOnly(issueIntake))}
              pullRequestReview={onceRead(macOnly(pullRequestReview))}
              keepAwake={onceRead(macOnly(keepAwake))}
              notifications={notifications}
              searchDocs={searchPaletteDocs}
              searchWorkItems={searchPaletteWorkItems}
            />
            {/* どの画面からでも開けるよう、枠に置く。画面を移っても入力を保つ。 */}
            <AddWorkItemDialog
              products={loadedItems(products)}
              pageProductId={pageProductId}
              setups={setups}
            />
            {/* 改善案の行の「タスクを足す」と、監査の指摘の「不具合のタスクを足す」から開く。通常のダイアログの下書きには触れず、入力はメモリにだけ持つ。 */}
            {/* 改善案からは、設定の行き先が使えるときだけ、そのプロダクトとリポジトリを選んで開く。 */}
            <SeededAddWorkItemDialog
              destination={liveDestination(
                factory?.settings.auditItemDestination ?? null,
                loadedItems(products),
              )}
              products={loadedItems(products)}
              pageProductId={pageProductId}
              setups={setups}
            />
            {/* どの画面からでも開けるよう、枠に置く。 */}
            <AddProductDialog />
            {/* ダイアログが閉じた後も、画面を移った後も知らせが残るよう、ダイアログの外の枠に置く。 */}
            <Toaster
              place={toastPlaceOf({
                buttonShown: !awayOpen,
                panelOpen: assistant.open,
                roomBeside: roomBesidePanel,
              })}
            />
            {/* 会話は、ここに置いた部品が持つ。画面を移っても残る。離席中は、出さずに残す。 */}
            <Assistant
              panel={assistant}
              narrowButton={askButton}
              hidden={awayOpen}
              path={pathname}
              isOverUsage={(now) => isOverUsageThreshold(factory, now)}
              docLabel={docLinkLabel}
              busy={assistantBusy}
            />
            {/* 離席中は、どの画面でも、画面全体を覆う。 */}
            <AwayLayer control={away} factory={factory} />
          </SidebarProvider>
        </ShellSwitchesProvider>
      </PageCommandsProvider>
    </>
  );
}
