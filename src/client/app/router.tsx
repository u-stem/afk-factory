import {
  type AnyRoute,
  createRootRoute,
  createRoute,
  createRouter,
  linkOptions,
  notFound,
  Outlet,
  redirect,
  useMatch,
  useRouterState,
} from "@tanstack/react-router";
import type { ComponentProps } from "react";

import { AppShell } from "@/client/app/app-shell";
import { ScreenErrorPage, ShellErrorPage } from "@/client/app/error-page";
import { NotFoundPage } from "@/client/app/not-found-page";
import { useShellSwitches } from "@/client/app/shell-switches";
import { WelcomeBackPage } from "@/client/app/welcome-back-page";
import { fetchLastAway } from "@/client/features/away/api/away-api";
import { fetchDataLocation } from "@/client/features/data-location/api/data-location-api";
import { LiveDataLocationRow } from "@/client/features/data-location/components/live-data-location-row";
import { DocPageView } from "@/client/features/docs/components/doc-page-view";
import { DocsFrame } from "@/client/features/docs/components/docs-frame";
import {
  findDocPage,
  FIRST_DOC_SLUG,
} from "@/client/features/docs/lib/doc-pages";
import { fetchFactory } from "@/client/features/factory/api/factory-api";
import { fetchRecentEfforts } from "@/client/features/factory/api/recent-efforts-api";
import { fetchStageUsage } from "@/client/features/factory/api/stage-usage-api";
import { AgentSettings } from "@/client/features/factory/components/agent-settings";
import { GitHubSettings } from "@/client/features/factory/components/github-settings";
import { GithubSyncButton } from "@/client/features/factory/components/github-sync-button";
import { McpOpenItemLimitRow } from "@/client/features/factory/components/mcp-open-item-limit-row";
import { UpdateVersionRow } from "@/client/features/factory/components/update-version-row";
import { showsStaleEfforts } from "@/client/features/factory/lib/launch-choice";
import {
  fetchAllScheduledChecks,
  fetchProduct,
  fetchProducts,
  fetchScheduledChecks,
  type ProductDetail,
} from "@/client/features/products/api/products-api";
import { ProductSettingsLink } from "@/client/features/products/components/product-settings-link";
import { ProductSettingsPage } from "@/client/features/products/components/product-settings-page";
import { ScheduledChecksPage } from "@/client/features/products/components/scheduled-checks-page";
import { useProductActions } from "@/client/features/products/hooks/use-product-actions";
import {
  loadedItems,
  toProductList,
} from "@/client/features/products/lib/product-list";
import { fetchProposals } from "@/client/features/proposals/api/proposals-api";
import { ProposalsPage } from "@/client/features/proposals/components/proposals-page";
import { GeneralSettings } from "@/client/features/settings/components/general-settings";
import { McpSettings } from "@/client/features/settings/components/mcp-settings";
import { NotificationsSettings } from "@/client/features/settings/components/notifications-settings";
import { SettingsPage } from "@/client/features/settings/components/settings-page";
import { fetchAuditCounts } from "@/client/features/stats/api/audit-api";
import { fetchStatsCached } from "@/client/features/stats/api/stats-api";
import { AuditTab } from "@/client/features/stats/components/audit-tab";
import { ChangeTables } from "@/client/features/stats/components/change-tables-view";
import { FailureSurgeNotice } from "@/client/features/stats/components/failure-surge-notice";
import { ModelCalls } from "@/client/features/stats/components/model-calls-view";
import { StatsBody } from "@/client/features/stats/components/stats-body";
import { StatsPage } from "@/client/features/stats/components/stats-page";
import {
  DEFAULT_STATS_PERIOD,
  readStatsSearch,
  type StatsPeriod,
  statsRange,
} from "@/client/features/stats/lib/stats-period";
import {
  activeStatsTab,
  statsPeriodNavigation,
  type StatsTab,
  statsTabLink,
} from "@/client/features/stats/lib/stats-tabs";
import {
  fetchCiFileContent,
  fetchCiFiles,
  fetchFinishedWorkItems,
  fetchLeftoverIssues,
  fetchRepositorySetups,
  fetchRunLog,
  fetchRuns,
  fetchWorkItem,
  fetchWorkItems,
  type WorkItemList,
} from "@/client/features/work-items/api/work-items-api";
import { WorkItemDetailPage } from "@/client/features/work-items/components/work-item-detail-page";
import {
  DoneWorkItems,
  OpenWorkItems,
  WorkItemsPage,
} from "@/client/features/work-items/components/work-items-page";
import { createCiFilesLoader } from "@/client/features/work-items/lib/ci-files-loader";
import {
  hasDescription,
  leavesResult,
} from "@/client/features/work-items/lib/investigation-result";
import { leftoverIssuesOf } from "@/client/features/work-items/lib/issue-leftover";
import { resultOrRunsTab } from "@/client/features/work-items/lib/result-or-runs-tab";
import { isFirstRun } from "@/client/features/work-items/lib/tab-empty-text";
import {
  DEFAULT_DONE_VIEW,
  DONE_PAGE_SIZE,
  type DoneView,
  parseDoneLimit,
  parseDoneView,
} from "@/client/features/work-items/lib/work-item-views";
import {
  parseLogAt,
  parseLogRun,
  selectLogRun,
} from "@/client/features/work-items/lib/work-log";
import { createFreshInvalidate } from "@/client/lib/fresh-invalidate";
import {
  createLastGoodLoader,
  createReloadSafeLoader,
} from "@/client/lib/last-good-loader";
import {
  bareRedirectTab,
  LIST_TABS,
  type ListTab,
  type SectionTab,
  tabCounts,
} from "@/client/lib/list-tabs";
import { parseSettingsRepository } from "@/client/lib/product-settings-path";
import { createReachableRetry } from "@/client/lib/reachable-retry";
import {
  parseScheduledChecksSearch,
  SCHEDULED_CHECKS_PATH,
  scheduledCheckTargetOf,
} from "@/client/lib/scheduled-checks-path";
import { createSourceStale, markStale } from "@/client/lib/stale-data";
import { sectionFactory } from "@/shared/work-item-sections";

// ルートの部品の中では、loader のデータを読むフックに `<typeof router>` を必ず渡す。
// 省くと、登録したルーターの型が、このファイルの部品自身を通して循環し、any に崩れて、型の食い違いを見逃すため。

// ルートの loader が読む、生きているプロダクトの一覧とファクトリーの状態。
// どちらも読めなくても投げず、最後に読めた値を返す(一度も読めていなければ、一覧は `failed`、ファクトリーは null)。
const loadProducts = createLastGoodLoader(fetchProducts);
const loadFactory = createLastGoodLoader(fetchFactory);
// 追加のダイアログが種別を絞り、追加と編集のダイアログが録画の欄を出すかを決めるのに使う、登録したリポジトリごとの状態。案内の材料なので、読めなくても画面は替えない。
// 一度も読めていなければ null で、ダイアログは種別を絞らず、理由の文も録画の欄も出さない(止めるのは、サーバーの着手の側)。
const loadSetups = createLastGoodLoader(fetchRepositorySetups);

const retryUntilReachable = createReachableRetry({
  now: Date.now,
  sleep: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
});

// 画面の loader を、読み直しの失敗と、サーバーが止まっている間に、画面をエラーに替えないように包む(`createReloadSafeLoader`)。
// 画面を出したままの読み直し(5秒ごとの読み直しを含む)が失敗したら、エラーの画面に替えず、最後に読めた値を出し続ける。
// サーバーにつながらないときは、前に開いた画面なら、そのとき読めた値で開き、初めて開く画面なら、前の画面を出したまま、つながるのを待つ。
// 前の値を出している間は、ファクトリーの知らせがそれを伝える(`useStaleData`)。
// サーバーが答えた失敗で画面を開けないときと、項目やプロダクトがない(404)ときは、エラーの画面と「見つかりません」の画面にする。
// `isMissing` は、読めた値が「項目がない」(404)の答えかを決める。ない答えは、覚えた値を捨てる。
// `report` は、知らせの出し先。1つのルートの loader が読む元を2つ持つときは、元ごとの出し先(`createSourceStale`)を渡す。
function reloadSafe<I, T>(
  read: (input: I) => Promise<T>,
  keyOf: (input: I) => string = () => "",
  isMissing?: (value: T) => boolean,
  report: (routeId: string, stale: boolean) => void = markStale,
) {
  return createReloadSafeLoader({
    read,
    keyOf,
    report,
    retry: retryUntilReachable,
    ...(isMissing === undefined ? {} : { isMissing }),
  });
}

// 画面は遅延読み込みにしない(docs/ui/principles.md の「ちらつかせない」)。
const rootRoute = createRootRoute({
  // 画面のデータを変えたら、`router.invalidate()` でこの3つも読み直す(docs/ui/principles.md の「画面のデータ」)。
  loader: async ({ route }) => {
    const [products, factory, setups] = await Promise.all([
      loadProducts(),
      loadFactory(),
      loadSetups(),
    ]);
    markStale(route.id, products.stale || factory.stale);
    return {
      products: toProductList(products.value),
      factory: factory.value,
      setups: setups.value,
    };
  },
  component: AppShell,
  notFoundComponent: NotFoundPage,
  // 枠そのものの例外では、枠の外に出すので、画面全体の中央に置く版を使う。
  errorComponent: ShellErrorPage,
});

// そのルートを、今描いているか。当たるかだけを受け取り、変わったときだけ描き直す。
// マッチをまるごと受け取る形(`useMatch`)は、読み直しのたびに変わる時刻なども含み、使う画面を5秒ごとに描き直すので、使わない。
function useIsDrawn(routeId: string): boolean {
  return useRouterState({
    select: (state) => state.matches.some((match) => match.routeId === routeId),
  });
}

// 描いているタブ。位置ではなく描いているマッチで決める(移る先の読み込みを待つ間は、前のタブの本文が出ているため)。
// 4つのタブのルートの ID を渡す。どれも描いていなければ、要対応にする(タブを決める前の根は、描かれずにタブへ置き換わる)。
function useListTab(routeIds: Readonly<Record<ListTab, string>>): ListTab {
  return (
    useRouterState({
      select: (state) =>
        LIST_TABS.find((tab) =>
          state.matches.some((match) => match.routeId === routeIds[tab]),
        ),
    }) ?? "attention"
  );
}

/** 要対応、自動、保留のタブの本文(`OpenWorkItems`)に渡すもののうち、`tab` 以外。 */
type OpenTabProps = Omit<ComponentProps<typeof OpenWorkItems>, "tab">;

// 要対応、自動、保留のタブのルート。全体の一覧(`workItemsRoute`)と、プロダクトのページ(`productRoute`)で、同じ形のものを作る。
// `parent` はタブの親のルート。`useOpenProps` は、枠が読んだ一覧から、タブの本文に渡すものを作るフック。
// 親のルートの型を引数にしたまま、型を保って返す。終了のタブは、loader が親の `params` を読むので、ここでは作らない。
// 汎用の親の下では、`params` の型が決まらず、読み違えを型が見つけられなくなるため。
// 描画の中では呼ばず、モジュールの読み込み時に1回だけ呼ぶ。作る部品が呼ぶたびに別の部品になり、タブが作り直されるため。
function createOpenTabRoutes<TParent extends AnyRoute>(
  parent: TParent,
  useOpenProps: () => OpenTabProps,
) {
  function OpenItemsRoute({ tab }: { tab: SectionTab }) {
    return <OpenWorkItems tab={tab} {...useOpenProps()} />;
  }

  function AttentionItemsRoute() {
    return <OpenItemsRoute tab="attention" />;
  }

  function AutoItemsRoute() {
    return <OpenItemsRoute tab="auto" />;
  }

  function HeldItemsRoute() {
    return <OpenItemsRoute tab="held" />;
  }

  return {
    attention: createRoute({
      getParentRoute: () => parent,
      path: "attention",
      component: AttentionItemsRoute,
    }),
    auto: createRoute({
      getParentRoute: () => parent,
      path: "auto",
      component: AutoItemsRoute,
    }),
    held: createRoute({
      getParentRoute: () => parent,
      path: "held",
      component: HeldItemsRoute,
    }),
  };
}

// 終了のタブの、URL の問い合わせ。`limit` は「さらに表示」で増やした件数で、省くと最初の件数で読む。
// `show` は並べるもので、省くと初めのもの(`DEFAULT_DONE_VIEW`)を並べる。
// どちらも URL に置き、読み込み直しと「戻る」と5秒ごとの読み直しで、同じものを読む。
// 読めない値でも、キーを undefined で返す。キーを省くと、ルーターが URL の元の値を残し、そのまま API に送ってしまうため。
function validateDoneSearch(search: Record<string, unknown>): {
  limit?: number | undefined;
  show?: DoneView | undefined;
} {
  return {
    limit: parseDoneLimit(search["limit"]),
    show: parseDoneView(search["show"]),
  };
}

// 終了のタブのルートの、2つの一覧(全体とプロダクト)で同じ設定。loader と部品は、読むものが違うので、それぞれが持つ。
const DONE_TAB_OPTIONS = {
  path: "done",
  validateSearch: validateDoneSearch,
  loaderDeps: ({
    search,
  }: {
    search: ReturnType<typeof validateDoneSearch>;
  }) => ({
    limit: search.limit ?? DONE_PAGE_SIZE,
    view: search.show ?? DEFAULT_DONE_VIEW,
  }),
  // 例外は、タブの本文の中ではなく、一覧の画面全体(プロダクトのページでは、ページ全体)に出す(枠の境界まで投げる)。
  // 本文の中に出すと、枠の見出しとタブの下に、エラーの画面の見出しが重なるため。
  errorComponent: false,
} as const;

// 終了のタブの中で、読むものを変える移動(「さらに表示」と、並べる項目の選択)。履歴は足さず、スクロールの位置も保つ。
const IN_PLACE_NAVIGATION = { replace: true, resetScroll: false } as const;

// 元の Issue が残っている項目。補う知らせなので、読めなくても投げず、一覧はそのまま出す。
// 読めなければ、最後に読めた値を出し、それを知らせる。一度も読めていなければ、残っている項目がないときと同じ見た目になる。
const loadLastLeftoverIssues = createLastGoodLoader(fetchLeftoverIssues);
async function loadLeftoverIssues(
  routeId: string,
  report: (routeId: string, stale: boolean) => void,
) {
  const { value, stale } = await loadLastLeftoverIssues();
  report(routeId, stale);
  return value ?? [];
}

// 作業項目の一覧の画面の枠。見出し、追加のボタン、要対応、自動、保留、終了のタブを持ち、タブの本文を `Outlet` に描く。
// 4つのタブ(`/attention`、`/auto`、`/held`、`/done`)を子のルートにして、タブを移っても枠を作り直さない。
// パスを持たない枠なので、「戻る」の画面の見分け(`screenKey`)では、4つのタブが同じ画面になる。
// 終了のタブ以外の3つは、枠が読んだ一覧を共有する。タブの名前の数が、ほかのタブの数も要るため。
// 終了のタブも、数のために枠の一覧を読む。終わった項目は数だけが載り、中身は終了のタブが別に読む。
// 元の Issue が残っている項目も、枠が読む。終了のタブの名前の点が、ほかのタブを開いているときも要るため。
const workItemsStale = createSourceStale(markStale);
const loadWorkItems = reloadSafe(
  () => fetchWorkItems(),
  undefined,
  undefined,
  workItemsStale("items"),
);

const workItemsRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "work-items",
  loader: async (context) => {
    const [list, leftovers] = await Promise.all([
      loadWorkItems(undefined, context),
      loadLeftoverIssues(context.route.id, workItemsStale("leftovers")),
    ]);
    return { ...list, leftovers };
  },
  component: WorkItemsRoute,
});

// 上の帯の右には、追加のボタンの左に、ラベルを付けた Issue と PR の「同期」を置く。
// 読むのはファクトリー全体の Issue と PR なので、プロダクトのページには置かない。
// 機能どうしは import しないので、枠が持つ同期を、ここで渡す。
function WorkItemsRoute() {
  const { items, leftovers } = workItemsRoute.useLoaderData<typeof router>();
  const { githubSync } = useShellSwitches();
  const tab = useListTab({
    attention: attentionItemsRoute.id,
    auto: autoItemsRoute.id,
    held: heldItemsRoute.id,
    done: doneItemsRoute.id,
  });
  return (
    <WorkItemsPage
      title="作業項目"
      toolbar={
        githubSync.available ? (
          <GithubSyncButton sync={githubSync} />
        ) : undefined
      }
      tab={tab}
      counts={tabCounts(items, undefined)}
      hasLeftoverIssues={leftovers.length > 0}
      links={{
        attention: linkOptions({ to: "/attention" }),
        auto: linkOptions({ to: "/auto" }),
        held: linkOptions({ to: "/held" }),
        done: linkOptions({ to: "/done" }),
      }}
    >
      <Outlet />
    </WorkItemsPage>
  );
}

// `/` は、タブを決める前の根で、開いたままにならない。人の出番があれば要対応へ、なければ自動へ、履歴を置き換えて移る。
// 枠が読んだ一覧で決めるので、読み込みの間は前の画面を出したまま、タブの本文が描かれる前に移る。違うタブや空の枠が先に出ない。
// 枠が読み込みに失敗したときは移らない(`bareRedirectTab`)。枠のエラーの表示を、移った先が隠さないため。
const workItemsIndexRoute = createRoute({
  getParentRoute: () => workItemsRoute,
  path: "/",
  loader: async ({ parentMatchPromise }) => {
    const tab = bareRedirectTab(await parentMatchPromise, undefined);
    if (tab === undefined) return;
    throw redirect({
      to: tab === "attention" ? "/attention" : "/auto",
      replace: true,
    });
  },
});

// 要対応、自動、保留のタブ。枠が読んだ一覧から、そのタブの項目を並べる。
function useAllOpenProps(): OpenTabProps {
  const { products, factory } = rootRoute.useLoaderData<typeof router>();
  const { items, doneCount } = workItemsRoute.useLoaderData<typeof router>();
  return {
    items,
    firstRun: isFirstRun(tabCounts(items, undefined), doneCount),
    products: loadedItems(products),
    productId: undefined,
    fixLimit: factory?.fixLimit,
    factory: sectionFactory(factory),
  };
}

const {
  attention: attentionItemsRoute,
  auto: autoItemsRoute,
  held: heldItemsRoute,
} = createOpenTabRoutes(workItemsRoute, useAllOpenProps);

const loadDoneItems = reloadSafe(
  (query: { limit: number; view: DoneView }) =>
    fetchFinishedWorkItems({
      limit: query.limit,
      productId: undefined,
      ...(query.view === "all" ? {} : { group: query.view }),
    }),
  (query) => `${query.limit} ${query.view}`,
);

const doneItemsRoute = createRoute({
  getParentRoute: () => workItemsRoute,
  ...DONE_TAB_OPTIONS,
  loader: (context) => loadDoneItems(context.deps, context),
  component: DoneItemsRoute,
});

function DoneItemsRoute() {
  const page = doneItemsRoute.useLoaderData<typeof router>();
  const { items, doneCount, leftovers } =
    workItemsRoute.useLoaderData<typeof router>();
  const { limit, view } = doneItemsRoute.useLoaderDeps<typeof router>();
  const navigate = doneItemsRoute.useNavigate();
  return (
    <DoneWorkItems
      items={page.items}
      leftovers={leftovers}
      firstRun={isFirstRun(tabCounts(items, undefined), doneCount)}
      finishedCount={doneCount}
      products={loadedItems(rootRoute.useLoaderData<typeof router>().products)}
      inProduct={false}
      view={view}
      onViewChange={(next) => {
        // 件数は、最初の件数に戻す。
        void navigate({
          ...IN_PLACE_NAVIGATION,
          search: { show: parseDoneView(next) },
        });
      }}
      limit={limit}
      hasMore={page.hasMore}
      onShowMore={(next) => {
        void navigate({
          ...IN_PLACE_NAVIGATION,
          search: (previous) => ({ ...previous, limit: next }),
        });
      }}
    />
  );
}

// 止めた実行の CI のファイルと、開いて出す差分の中身を読む。項目の詳細の loader が、項目と実行を読んだ後に使う。
const ciFilesLoader = createCiFilesLoader({
  list: fetchCiFiles,
  content: fetchCiFileContent,
});

// 作業項目の詳細の枠。見出し、タブ、属性の欄、上の帯の操作を持ち、タブ(説明、結果、状況、作業ログ)の本文も描く。
// タブを子のルートにして、タブを移っても枠を作り直さない(docs/ui/detail.md の「詳細の実行の情報」)。
// 結果のタブは、調査とレビューの項目だけが持つ。ほかの種別の項目で開いたときは、存在しないパスと同じ 404 の画面にする。
// 説明のタブは、レビューと監査の項目だけが持たない。開いたときは、別のタブへ移る(`workItemDescriptionRoute`)。
// 子のルートは、どのタブかを URL で表すだけで、描くものは持たない。説明、結果、状況のタブは、この枠が読んだ項目と実行を使うため、読むものも持たない。
// 作業ログのタブだけは、実行1つ分のログを、自分の loader で読む(`workItemLogRoute`)。ほかのタブを開いたときは、読まない。
// 項目と実行は、並べて読む。
const loadItemAndRuns = reloadSafe(
  (id: string) => Promise.all([fetchWorkItem(id), fetchRuns(id)]),
  (id) => id,
  ([item, runs]) => item === undefined || runs === undefined,
);

// 結果のタブのパス。末尾の `/` は許す。
const RESULT_PATH = /\/result\/?$/;

const workItemRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/items/$id",
  loader: async ({ params, location, ...context }) => {
    const [item, runs] = await loadItemAndRuns(params.id, context);
    // ない ID は、存在しないパスと同じ 404 の画面にする。
    // 片方を読む間に消されたときも、同じにする。
    if (item === undefined || runs === undefined) throw notFound();
    if (RESULT_PATH.test(location.pathname) && !leavesResult(item.kind)) {
      throw notFound();
    }
    // 止めた実行の CI のファイルは、実行を読んでから読む。止めた実行かは、実行で決まるため。
    return { item, runs, ciFiles: await ciFilesLoader.load(params.id, runs) };
  },
  component: WorkItemRoute,
});

function WorkItemRoute() {
  const { item, runs, ciFiles } = workItemRoute.useLoaderData<typeof router>();
  const { products, factory, setups } =
    rootRoute.useLoaderData<typeof router>();
  // 描いているタブ。位置ではなく描いているマッチで決める(移る先の読み込みを待つ間は、前のタブの本文が出ているため)。
  const onRuns = useIsDrawn(workItemRunsRoute.id);
  const onResult = useIsDrawn(workItemResultRoute.id);
  const logMatch = useMatch({
    from: workItemLogRoute.id,
    shouldThrow: false,
    // 使う値だけを受け取る。マッチをまるごと受け取ると、読み直しのたびに変わる時刻なども含み、毎回描き直すため。
    select: ({ loaderData, search }) => ({ loaderData, at: search.at }),
  });
  // この枠は、子のルートを描かない(`Outlet` を置かない)ので、ログを読めなかったことも、ここで伝える。伝えないと、「ログがない」に見えるため。
  const logError = useRouterState({
    select: ({ matches }) =>
      matches.find(({ routeId }) => routeId === workItemLogRoute.id)?.error,
    structuralSharing: false,
  });
  if (logError !== undefined) throw logError;
  const navigate = workItemRoute.useNavigate();
  // 機能どうしは import しないので、ファクトリーの状態から直しの上限と、次に PR を確かめる時刻だけを取り出して渡す。
  return (
    <WorkItemDetailPage
      tab={
        onRuns
          ? "runs"
          : onResult
            ? "result"
            : logMatch !== undefined
              ? "log"
              : "description"
      }
      item={item}
      runs={runs}
      products={loadedItems(products)}
      setups={setups}
      fixLimit={factory?.fixLimit}
      ciFiles={ciFiles}
      workLog={logMatch?.loaderData ?? null}
      focusLastStatement={logMatch?.at === "last"}
      // 回を選ぶと、実行の ID を問い合わせに置く。選んだ回へ移るだけなので、スクロールの位置は保つ。
      onSelectLogRun={(runId) => {
        void navigate({
          to: "/items/$id/log",
          params: { id: item.id },
          search: { run: runId },
          resetScroll: false,
        });
      }}
    />
  );
}

// レビューと監査の項目は、説明を持たないので、結果か状況のタブへ、履歴を置き換えて移る。
// 項目は、親の loader が読んだものを使う。親が読めていないときは、親のエラーの画面が出るので、移らない。
const workItemDescriptionRoute = createRoute({
  getParentRoute: () => workItemRoute,
  path: "/",
  loader: async ({ params, parentMatchPromise }) => {
    const parent = await parentMatchPromise;
    if (parent.status !== "success" || parent.loaderData === undefined) return;
    const { item } = parent.loaderData;
    if (hasDescription(item)) return;
    throw redirect({
      to:
        resultOrRunsTab(item.status) === "result"
          ? "/items/$id/result"
          : "/items/$id/runs",
      params: { id: params.id },
      replace: true,
    });
  },
});

const workItemResultRoute = createRoute({
  getParentRoute: () => workItemRoute,
  path: "result",
});

const workItemRunsRoute = createRoute({
  getParentRoute: () => workItemRoute,
  path: "runs",
});

// 作業ログのタブの、URL の問い合わせ。`run` は見せる実行の ID で、省くと、いちばん新しい実行である。
// `at` は、`last` のとき、着いた所で最後の文が見えるようにする。状況のタブの止まりの回のリンクが付ける。省くと、ログの先頭に着く。
// 読めない値でも、キーを undefined で返す。キーを省くと、ルーターが URL の元の値を残すため。
function validateLogSearch(search: Record<string, unknown>): {
  run?: string | undefined;
  at?: "last" | undefined;
} {
  return { run: parseLogRun(search["run"]), at: parseLogAt(search["at"]) };
}

// 実行1つ分の作業ログ。5秒ごとの読み直しで、進行中の実行のログが伸びる。
// 項目と実行は、親の loader が読んだものを使う。ない実行(`run` が、この項目の実行にないとき)は、存在しないパスと同じ 404 の画面にする。
const loadWorkLog = reloadSafe(
  (input: { id: string; runId: string }) => fetchRunLog(input.id, input.runId),
  (input) => `${input.id} ${input.runId}`,
  (log) => log === undefined,
);

const workItemLogRoute = createRoute({
  getParentRoute: () => workItemRoute,
  path: "log",
  validateSearch: validateLogSearch,
  loaderDeps: ({ search }) => ({ run: search.run }),
  loader: async ({ params, deps, parentMatchPromise, ...context }) => {
    const parent = await parentMatchPromise;
    // 親が読めていないときは、親のエラーの画面が出るので、ここでは読まない。
    if (parent.status !== "success" || parent.loaderData === undefined) {
      return { runId: null, log: null };
    }
    const selection = selectLogRun(parent.loaderData.runs, deps.run);
    if (selection.kind === "unknown") throw notFound();
    if (selection.kind === "none") return { runId: null, log: null };
    const log = await loadWorkLog(
      { id: params.id, runId: selection.run.id },
      context,
    );
    // 読む間に、項目か実行が消されたときも、同じにする。
    if (log === undefined) throw notFound();
    return { runId: selection.run.id, log };
  },
});

// 期間の数字は、期間の終わり(今日)を、読むたびに決める。日付をまたいで開いたままでも、次の読み直しで今日になる。
const loadStats = reloadSafe(
  (period: StatsPeriod) => fetchStatsCached(statsRange(period, Date.now())),
  (period) => period,
);

// 統計の画面の枠。見出し、期間の選択欄、タブを持ち、タブの本文を `Outlet` に描く。
// タブ(`STATS_TAB_PATHS`)を子のルートにして、タブを移っても枠を作り直さない。
// 数字は、枠が1回だけ読む。「監査」のほかのタブは、同じ数字を、別の形で見せる。タブを移っても、要求は送らない。
// 「監査」のタブは、期間の監査の数を、自分の loader で読む(`statsAuditsRoute`)。
// URL の問い合わせ(`readStatsSearch`)の `period` は、枠が持つ。どのタブも、同じ期間を見る。
const statsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/stats",
  validateSearch: readStatsSearch,
  loaderDeps: ({ search }) => ({
    period: search.period ?? DEFAULT_STATS_PERIOD,
  }),
  loader: (context) => loadStats(context.deps.period, context),
  component: StatsRoute,
});

function StatsRoute() {
  const { period } = statsRoute.useLoaderDeps<typeof router>();
  const navigate = statsRoute.useNavigate();
  // 描いているタブ。位置ではなく描いているマッチで決める(移る先の読み込みを待つ間は、前のタブの本文が出ているため)。
  const tab: StatsTab = activeStatsTab({
    reviews: useIsDrawn(statsReviewsRoute.id),
    changes: useIsDrawn(statsChangesRoute.id),
    models: useIsDrawn(statsModelsRoute.id),
    audits: useIsDrawn(statsAuditsRoute.id),
    failures: useIsDrawn(statsFailuresRoute.id),
  });
  // タブを移るリンクの期間と、期間を選んだときの移動は、`statsTabLink` と `statsPeriodNavigation` が決める。
  return (
    <StatsPage
      period={period}
      tab={tab}
      links={{
        pullRequests: linkOptions(statsTabLink("pullRequests", period)),
        reviews: linkOptions(statsTabLink("reviews", period)),
        changes: linkOptions(statsTabLink("changes", period)),
        models: linkOptions(statsTabLink("models", period)),
        audits: linkOptions(statsTabLink("audits", period)),
        failures: linkOptions(statsTabLink("failures", period)),
      }}
      onChangePeriod={(next) => {
        void navigate(statsPeriodNavigation(tab, next));
      }}
    >
      <Outlet />
    </StatsPage>
  );
}

// `/stats` は、タブを決める前の根で、開いたままにならない。PR のタブへ、履歴を置き換えて移る。
// 期間は引き継ぐ。読み込みの前に移るので、枠の数字は、移った先で1回だけ読む。
const statsIndexRoute = createRoute({
  getParentRoute: () => statsRoute,
  path: "/",
  beforeLoad: ({ search }) => {
    throw redirect({
      ...statsTabLink("pullRequests", search.period ?? DEFAULT_STATS_PERIOD),
      replace: true,
    });
  },
});

function StatsPullRequestsRoute() {
  return (
    <StatsBody
      tab="pullRequests"
      stats={statsRoute.useLoaderData<typeof router>()}
    />
  );
}

const statsPullRequestsRoute = createRoute({
  getParentRoute: () => statsRoute,
  path: "pull-requests",
  component: StatsPullRequestsRoute,
});

function StatsReviewsRoute() {
  return (
    <StatsBody
      tab="reviews"
      stats={statsRoute.useLoaderData<typeof router>()}
    />
  );
}

const statsReviewsRoute = createRoute({
  getParentRoute: () => statsRoute,
  path: "reviews",
  component: StatsReviewsRoute,
});

function StatsChangesRoute() {
  return (
    <ChangeTables metrics={statsRoute.useLoaderData<typeof router>().metrics} />
  );
}

const statsChangesRoute = createRoute({
  getParentRoute: () => statsRoute,
  path: "changes",
  component: StatsChangesRoute,
});

function StatsModelsRoute() {
  return (
    <ModelCalls
      calls={statsRoute.useLoaderData<typeof router>().metrics.modelCalls}
    />
  );
}

const statsModelsRoute = createRoute({
  getParentRoute: () => statsRoute,
  path: "models",
  component: StatsModelsRoute,
});

// 「監査」のタブの数は、毎回読む。同じ範囲を使い回さない(統計の数字の `fetchStatsCached` とは違う)。
// 読むのは、このタブを開いている間だけで、1回の問い合わせである。
// 範囲は、統計の数字と同じ両端の日付で決める。
const loadAudits = reloadSafe(
  (period: StatsPeriod) => fetchAuditCounts(statsRange(period, Date.now())),
  (period) => period,
);

function StatsAuditsRoute() {
  return (
    <AuditTab
      audits={statsAuditsRoute.useLoaderData<typeof router>()}
      // ファクトリーの状態を読めていないときは、切とは言わない。
      enabled={
        rootRoute.useLoaderData<typeof router>().factory?.settings
          .mergedAudit !== false
      }
    />
  );
}

const statsAuditsRoute = createRoute({
  getParentRoute: () => statsRoute,
  path: "audits",
  loaderDeps: ({ search }) => ({
    period: search.period ?? DEFAULT_STATS_PERIOD,
  }),
  loader: (context) => loadAudits(context.deps.period, context),
  component: StatsAuditsRoute,
});

function StatsFailuresRoute() {
  const { factory } = rootRoute.useLoaderData<typeof router>();
  const surge = factory?.attention.find(
    (entry) => entry.kind === "internal_error_surge",
  );
  return (
    <>
      {surge !== undefined && (
        <FailureSurgeNotice startedAt={surge.startedAt} now={new Date()} />
      )}
      <StatsBody
        tab="failures"
        stats={statsRoute.useLoaderData<typeof router>()}
      />
    </>
  );
}

const statsFailuresRoute = createRoute({
  getParentRoute: () => statsRoute,
  path: "failures",
  component: StatsFailuresRoute,
});

// 改善案の画面。期間で絞らず、すべての期間の案を読む。
// 画面を開くたびと、読み直しのたびに、毎回読む。使い回さない。案の扱いを変えた直後の読み直しで、前の扱いを返さないため。
// 読み直しに失敗したときは、最後に読めた内容を出し続け、知らせはこの画面のルートにだけ付く(`reloadSafe`)。
// 開くときに、サーバーが失敗を答えたら、この画面のエラーの画面になり、そこから読み直せる。
const loadProposals = reloadSafe(() => fetchProposals());

const proposalsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/proposals",
  loader: (context) => loadProposals(undefined, context),
  component: ProposalsRoute,
});

function ProposalsRoute() {
  const { factory } = rootRoute.useLoaderData<typeof router>();
  return (
    <ProposalsPage
      proposals={proposalsRoute.useLoaderData<typeof router>().proposals}
      // ファクトリーの状態を読めていないときは、切とは言わない。
      enabled={factory?.settings.mergedAudit !== false}
      now={new Date()}
    />
  );
}

// 定期の確認の画面。すべてのプロダクトの行を1回で読む。
// 読み直しに失敗したときは、最後に読めた内容を出し続け、知らせはこの画面のルートにだけ付く(`reloadSafe`)。
const loadScheduledChecks = reloadSafe(() => fetchAllScheduledChecks());

const scheduledChecksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: SCHEDULED_CHECKS_PATH,
  // 通知が、着く行を指すために付ける。行へ着いたら、画面が消す。
  validateSearch: parseScheduledChecksSearch,
  loader: (context) => loadScheduledChecks(undefined, context),
  component: ScheduledChecksRoute,
});

function ScheduledChecksRoute() {
  const navigate = scheduledChecksRoute.useNavigate();
  return (
    <ScheduledChecksPage
      rows={scheduledChecksRoute.useLoaderData<typeof router>()}
      products={loadedItems(rootRoute.useLoaderData<typeof router>().products)}
      target={scheduledCheckTargetOf(scheduledChecksRoute.useSearch())}
      onArrived={() => {
        void navigate({ ...IN_PLACE_NAVIGATION, search: {} });
      }}
    />
  );
}

// ドキュメントの画面の枠。ページの一覧を持ち、開いているページを `Outlet` に描く。
// ページを子のルートにして、ページを移っても枠を作り直さない。
// 文書は、画面のバンドルに入っているので、サーバーからは読まない。
const docsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/docs",
  component: DocsRoute,
});

function DocsRoute() {
  // 描いているページ。位置ではなく描いているマッチで決める(設定の枠と同じ)。
  const page = useMatch({
    from: docsPageRoute.id,
    shouldThrow: false,
    select: ({ params }) => params.page,
  });
  return (
    <DocsFrame current={page}>
      <Outlet />
    </DocsFrame>
  );
}

// `/docs` は、ページを決める前の根で、開いたままにならない。最初のページへ、履歴を置き換えて移る。
const docsIndexRoute = createRoute({
  getParentRoute: () => docsRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({
      to: "/docs/$page",
      params: { page: FIRST_DOC_SLUG },
      replace: true,
    });
  },
});

const docsPageRoute = createRoute({
  getParentRoute: () => docsRoute,
  path: "$page",
  loader: ({ params }) => {
    const page = findDocPage(params.page);
    if (page === undefined) throw notFound();
    return page;
  },
  component: DocsPageRoute,
});

function DocsPageRoute() {
  const page = docsPageRoute.useLoaderData<typeof router>();
  // 前のページの、開いた目次と、コピーの印を持ち越さないよう、作り直す。
  return <DocPageView key={page.slug} page={page} />;
}

// 設定の画面の枠。見出しと、全般、エージェント、GitHub、通知、MCP のタブを持ち、ページの本文を `Outlet` に描く。
// 5つのページを子のルートにして、ページを移っても枠を作り直さない。
// 子のルートは、どのページかを URL で表し、そのページの本文だけを描く。ファクトリーの状態は、ルートの loader が読んだものを使い、そのページだけが使うものは、子のルートの loader が読む。
// 一覧の枠(`workItemsRoute`)と同じく、最初のページ(全般)は枠のパス(`/settings`)そのものにする。
// 枠の loader は、ファクトリーの状態を読み直す。「全般」の「版の行」が、新しい版の状態を出すため。
// 根の loader は、設定へ移っただけでは動かないので、設定を開くたびに、ここで読む。読めなくても投げず、最後に読めた値を返す。
const loadSettingsFactory = createLastGoodLoader(fetchFactory);
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  loader: async ({ route }) => {
    const factory = await loadSettingsFactory();
    markStale(route.id, factory.stale);
    return { factory: factory.value };
  },
  component: SettingsRoute,
});

function SettingsRoute() {
  // 描いているページ。位置ではなく描いているマッチで決める(移る先の読み込みを待つ間は、前のページの本文が出ているため)。
  const onAgent = useIsDrawn(settingsAgentRoute.id);
  const onGitHub = useIsDrawn(settingsGitHubRoute.id);
  const onNotifications = useIsDrawn(settingsNotificationsRoute.id);
  const onMcp = useIsDrawn(settingsMcpRoute.id);
  return (
    <SettingsPage
      view={
        onAgent
          ? "agent"
          : onGitHub
            ? "github"
            : onNotifications
              ? "notifications"
              : onMcp
                ? "mcp"
                : "general"
      }
      links={{
        general: linkOptions({ to: "/settings" }),
        agent: linkOptions({ to: "/settings/agent" }),
        github: linkOptions({ to: "/settings/github" }),
        notifications: linkOptions({ to: "/settings/notifications" }),
        mcp: linkOptions({ to: "/settings/mcp" }),
      }}
    >
      <Outlet />
    </SettingsPage>
  );
}

const settingsGeneralRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/",
  // データの場所は、このページだけが使うので、このページの loader が読む。読めなければ null にして、行を置かない。
  loader: async () => ({ dataLocation: await fetchDataLocation() }),
  component: SettingsGeneralRoute,
});

function SettingsGeneralRoute() {
  // 機能どうしは import しないので、「データの場所の行」と、ファクトリーの状態から作る「版の行」は、app が渡す。読めていないときは、行を置かない。
  const { factory } = settingsRoute.useLoaderData<typeof router>();
  const { dataLocation } = settingsGeneralRoute.useLoaderData<typeof router>();
  return (
    <GeneralSettings>
      {dataLocation !== null && <LiveDataLocationRow location={dataLocation} />}
      {factory !== null && (
        <UpdateVersionRow
          version={factory.version}
          update={factory.update}
          running={factory.running}
          autoUpdate={factory.settings.autoUpdate}
          autoUpdateIntervalHours={factory.settings.autoUpdateIntervalHours}
        />
      )}
    </GeneralSettings>
  );
}

// 最近使われた effort。添えるだけの文なので、読めなくても投げず、ページを開く。
// 読み直しの失敗では、最後に読めた値を出し続ける。文が消えると、下の行が動くため(docs/ui/principles.md の「ちらつかせない」)。
const loadRecentEfforts = createLastGoodLoader(fetchRecentEfforts);
// 工程ごとの実績。読めなくても上限を変えられるよう、設定とは別に読み、投げない。
const loadStageUsage = createLastGoodLoader(fetchStageUsage);
const settingsAgentRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "agent",
  // 最近使われた effort と、工程ごとの実績は、このページだけが使うので、このページの loader が読む。
  // 一度も読めていなければ null にする。effort は文を添えず、実績は読めなかったことを書く。
  loader: async ({ route }) => {
    const [efforts, usage] = await Promise.all([
      loadRecentEfforts(),
      loadStageUsage(),
    ]);
    markStale(route.id, showsStaleEfforts(efforts) || usage.stale);
    return { recentEfforts: efforts.value, stageUsages: usage.value };
  },
  component: SettingsAgentRoute,
});

function SettingsAgentRoute() {
  // 機能どうしは import しないので、ファクトリーの状態と、枠が持つ入切は app が渡す。
  const { keepAwake } = useShellSwitches();
  const { recentEfforts, stageUsages } =
    settingsAgentRoute.useLoaderData<typeof router>();
  return (
    <AgentSettings
      factory={rootRoute.useLoaderData<typeof router>().factory}
      recentEfforts={recentEfforts}
      stageUsages={stageUsages}
      keepAwake={keepAwake}
    />
  );
}

const settingsGitHubRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "github",
  component: SettingsGitHubRoute,
});

function SettingsGitHubRoute() {
  // 機能どうしは import しないので、ファクトリーの状態と、枠が持つ入切は app が渡す。
  const { issueIntake, pullRequestReview } = useShellSwitches();
  const { factory, products } = rootRoute.useLoaderData<typeof router>();
  return (
    <GitHubSettings
      factory={factory}
      products={loadedItems(products)}
      issueIntake={issueIntake}
      pullRequestReview={pullRequestReview}
    />
  );
}

const settingsNotificationsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "notifications",
  component: SettingsNotificationsRoute,
});

function SettingsNotificationsRoute() {
  // 機能どうしは import しないので、枠が持つ通知の入切は app が渡す。
  const { notifications } = useShellSwitches();
  return <NotificationsSettings notifications={notifications} />;
}

const settingsMcpRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "mcp",
  component: SettingsMcpRoute,
});

function SettingsMcpRoute() {
  // 機能どうしは import しないので、登録の行と、ファクトリーの上限の行は、app が並べる。
  return (
    <>
      <McpSettings />
      <McpOpenItemLimitRow
        factory={rootRoute.useLoaderData<typeof router>().factory}
      />
    </>
  );
}

// 離席から戻ったときの「おかえり」の画面。最後に終えた離席の要約を、画面を開くたびと、読み直しのたびに読む。
// 開き直した要約は、項目の今の状態で出し直されるので、使い回さない。
// 読み直しに失敗したときは、最後に読めた内容を出し続け、知らせはこの画面のルートにだけ付く(`reloadSafe`)。
// 終えた離席がないとき(答えが null)は、覚えた値を捨てる。
const loadLastAway = reloadSafe(
  () => fetchLastAway(),
  () => "",
  (summary) => summary === null,
);

// 終えた離席がなければ、作業項目へ移る。
const welcomeBackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/welcome-back",
  loader: async (context) => {
    const summary = await loadLastAway(undefined, context);
    if (summary === null) throw redirect({ to: "/", replace: true });
    return summary;
  },
  component: WelcomeBackRoute,
});

function WelcomeBackRoute() {
  return (
    <WelcomeBackPage
      summary={welcomeBackRoute.useLoaderData<typeof router>()}
    />
  );
}

// プロダクトのページ。`/` と同じ形で、見出しをプロダクトの名前にし、そのプロダクトの項目だけを並べる。
// 見出し、追加のボタン、4つのタブ、⌘K のコマンド、ダイアログを持ち、タブの本文を `Outlet` に描く。
// 4つのタブを子のルートにして、タブを移っても枠を作り直さない。
// 作り直した要素には、止まったポインターのホバーが、次にポインターが動くまで当たらない。
// 一覧は、並べ替えの状態を全件で持つので、絞らずに全件を読む(useWorkItemOrder)。プロダクトとは、並べて読む。
// 終了のタブ以外の3つは、枠が読んだ一覧を共有する。終了のタブも、タブの名前の数のために、枠の一覧を読む。
// 3つの読み込みは同じルートの知らせを出すので、まとめて1つにする。読めなかった一覧が、読めたプロダクトに隠れないため。
const productStale = createSourceStale(markStale);
const loadProduct = reloadSafe(
  fetchProduct,
  (id) => id,
  (product) => product === undefined,
  productStale("product"),
);
const loadProductWorkItems = reloadSafe(
  () => fetchWorkItems(),
  undefined,
  undefined,
  productStale("items"),
);

const productRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/products/$id",
  loader: async ({ params, ...context }) => {
    const [product, list, leftovers] = await Promise.all([
      loadProduct(params.id, context),
      loadProductWorkItems(undefined, context),
      loadLeftoverIssues(context.route.id, productStale("leftovers")),
    ]);
    // ない ID と、消したプロダクトは、存在しないパスと同じ 404 の画面にする。
    if (product === undefined) throw notFound();
    return {
      product,
      items: list.items,
      leftovers: leftoverIssuesOf(leftovers, product.id),
      // 終わった項目の数。一覧が空のときの文を決めるのに使う。中身は、終了のタブが別に読む。
      doneCount: list.doneCountByProduct[product.id] ?? 0,
    };
  },
  component: ProductRoute,
});

function ProductRoute() {
  const { product, items, leftovers } =
    productRoute.useLoaderData<typeof router>();
  return (
    // ルーターは、同じルートで `params` だけが変わっても、部品を作り直さない。
    // 作り直して、ほかのプロダクトへ移ったときに、行が出入りする動きと、空だったかの判定と、ダイアログの状態を持ち越さないようにする。
    <ProductPage
      key={product.id}
      product={product}
      items={items}
      hasLeftoverIssues={leftovers.length > 0}
    />
  );
}

// 上の階層の画面がないので、「戻る」は置かない(スマホの幅では、帯の左に「サイドバーを開く」が出る)。
// 上の帯の右には、追加のボタンの左に、設定の画面へ移る「プロダクトの設定」だけを足す。名前の変更と削除は、設定の画面と ⌘K に置く。
// ⌘K の「このプロダクト」は、この画面にも置く。「名前を変更」は、設定の画面へ移って、名前の欄へフォーカスを移す。
function ProductPage({
  product,
  items,
  hasLeftoverIssues,
}: {
  product: ProductDetail;
  items: WorkItemList["items"];
  hasLeftoverIssues: boolean;
}) {
  const actions = useProductActions(product);
  // 描いているタブ。移る先の読み込みを待つ間は、前のタブの本文が出ているので、位置ではなく描いているマッチで決める。
  const tab = useListTab({
    attention: productAttentionItemsRoute.id,
    auto: productAutoItemsRoute.id,
    held: productHeldItemsRoute.id,
    done: productDoneItemsRoute.id,
  });
  const params = { id: product.id };
  return (
    <>
      <WorkItemsPage
        title={product.name}
        toolbar={<ProductSettingsLink productId={product.id} />}
        commands={actions.commands}
        tab={tab}
        counts={tabCounts(items, product.id)}
        hasLeftoverIssues={hasLeftoverIssues}
        links={{
          attention: linkOptions({ to: "/products/$id/attention", params }),
          auto: linkOptions({ to: "/products/$id/auto", params }),
          held: linkOptions({ to: "/products/$id/held", params }),
          done: linkOptions({ to: "/products/$id/done", params }),
        }}
      >
        <Outlet />
      </WorkItemsPage>
      {actions.dialogs}
    </>
  );
}

// `/products/$id` は、タブを決める前の根で、開いたままにならない。全体の一覧の `/` と同じく、タブへ置き換わる。
// そのプロダクトの項目の数で決める。枠が読み込みに失敗したときは移らない。
const productIndexRoute = createRoute({
  getParentRoute: () => productRoute,
  path: "/",
  loader: async ({ params, parentMatchPromise }) => {
    const tab = bareRedirectTab(await parentMatchPromise, params.id);
    if (tab === undefined) return;
    throw redirect({
      to:
        tab === "attention" ? "/products/$id/attention" : "/products/$id/auto",
      params,
      replace: true,
    });
  },
});

// 要対応、自動、保留のタブ。枠が読んだ一覧から、そのプロダクトの、そのタブの項目を並べる。
function useProductOpenProps(): OpenTabProps {
  const { product, items, doneCount } =
    productRoute.useLoaderData<typeof router>();
  const { factory } = rootRoute.useLoaderData<typeof router>();
  // 機能どうしは import しないので、ファクトリーの状態から直しの上限と自動進行の入切だけを取り出して渡す。
  return {
    items,
    firstRun: isFirstRun(tabCounts(items, product.id), doneCount),
    products: [],
    productId: product.id,
    fixLimit: factory?.fixLimit,
    factory: sectionFactory(factory),
  };
}

const {
  attention: productAttentionItemsRoute,
  auto: productAutoItemsRoute,
  held: productHeldItemsRoute,
} = createOpenTabRoutes(productRoute, useProductOpenProps);

const loadProductDoneItems = reloadSafe(
  (query: { limit: number; view: DoneView; productId: string }) =>
    fetchFinishedWorkItems({
      limit: query.limit,
      productId: query.productId,
      ...(query.view === "all" ? {} : { group: query.view }),
    }),
  (query) => `${query.productId} ${query.limit} ${query.view}`,
);

const productDoneItemsRoute = createRoute({
  getParentRoute: () => productRoute,
  ...DONE_TAB_OPTIONS,
  loader: ({ params, deps, ...context }) =>
    loadProductDoneItems({ ...deps, productId: params.id }, context),
  component: ProductDoneItemsRoute,
});

function ProductDoneItemsRoute() {
  const page = productDoneItemsRoute.useLoaderData<typeof router>();
  const { product, items, doneCount, leftovers } =
    productRoute.useLoaderData<typeof router>();
  const { limit, view } = productDoneItemsRoute.useLoaderDeps<typeof router>();
  const navigate = productDoneItemsRoute.useNavigate();
  return (
    <DoneWorkItems
      items={page.items}
      leftovers={leftovers}
      firstRun={isFirstRun(tabCounts(items, product.id), doneCount)}
      finishedCount={doneCount}
      products={[]}
      inProduct
      view={view}
      onViewChange={(next) => {
        void navigate({
          ...IN_PLACE_NAVIGATION,
          search: { show: parseDoneView(next) },
        });
      }}
      limit={limit}
      hasMore={page.hasMore}
      onShowMore={(next) => {
        void navigate({
          ...IN_PLACE_NAVIGATION,
          search: (previous) => ({ ...previous, limit: next }),
        });
      }}
    />
  );
}

// プロダクトの設定の画面。プロダクトのページの下の階層の、別の画面にする。
// プロダクトのページの子にはしない。「戻る」の画面の見分け(`screenKey`)は、ページのルートの直下を同じ画面とみなすので、
// 子にすると、「戻る」がプロダクトのページを飛ばして、その前の画面へ戻るため。
// 定期の確認の行は、リポジトリを外したときに消える流し方を伝えるために、プロダクトと一緒に読む。
const loadProductForSettings = reloadSafe(
  async (id: string) => {
    const [product, scheduledChecks] = await Promise.all([
      fetchProduct(id),
      fetchScheduledChecks(id),
    ]);
    return product === undefined || scheduledChecks === undefined
      ? undefined
      : { product, scheduledChecks };
  },
  (id) => id,
  (settings) => settings === undefined,
);

// 設定の画面の、URL の問い合わせ。`repository` は、着いたときにフォーカスを受ける行のリポジトリ。
// 着手できない理由の文のリンク、ファクトリーの知らせが、解く行を指すために付ける。
// 読めない値でも、キーを undefined で返す。キーを省くと、ルーターが URL の元の値を残すため。
function validateSettingsSearch(search: Record<string, unknown>): {
  repository?: string | undefined;
} {
  return { repository: parseSettingsRepository(search["repository"]) };
}

const productSettingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/products/$id/settings",
  validateSearch: validateSettingsSearch,
  loader: async ({ params, ...context }) => {
    const settings = await loadProductForSettings(params.id, context);
    // ない ID と、消したプロダクトは、存在しないパスと同じ 404 の画面にする。
    if (settings === undefined) throw notFound();
    return settings;
  },
  component: ProductSettingsRoute,
});

function ProductSettingsRoute() {
  const { product, scheduledChecks } =
    productSettingsRoute.useLoaderData<typeof router>();
  const { repository } = productSettingsRoute.useSearch();
  // ほかのプロダクトの設定へ移ったときに、入力中の値とダイアログの状態を持ち越さないよう、作り直す。
  return (
    <ProductSettingsPage
      key={product.id}
      product={product}
      factory={rootRoute.useLoaderData<typeof router>().factory}
      scheduledChecks={scheduledChecks}
      focusRepository={repository}
    />
  );
}

const routeTree = rootRoute.addChildren([
  workItemsRoute.addChildren([
    workItemsIndexRoute,
    attentionItemsRoute,
    autoItemsRoute,
    heldItemsRoute,
    doneItemsRoute,
  ]),
  workItemRoute.addChildren([
    workItemDescriptionRoute,
    workItemResultRoute,
    workItemRunsRoute,
    workItemLogRoute,
  ]),
  statsRoute.addChildren([
    statsIndexRoute,
    statsPullRequestsRoute,
    statsReviewsRoute,
    statsChangesRoute,
    statsModelsRoute,
    statsAuditsRoute,
    statsFailuresRoute,
  ]),
  proposalsRoute,
  scheduledChecksRoute,
  welcomeBackRoute,
  docsRoute.addChildren([docsIndexRoute, docsPageRoute]),
  settingsRoute.addChildren([
    settingsGeneralRoute,
    settingsAgentRoute,
    settingsGitHubRoute,
    settingsNotificationsRoute,
    settingsMcpRoute,
  ]),
  productRoute.addChildren([
    productIndexRoute,
    productAttentionItemsRoute,
    productAutoItemsRoute,
    productHeldItemsRoute,
    productDoneItemsRoute,
  ]),
  productSettingsRoute,
]);

/** 管理画面のルーター。サーバーは API 以外のどのパスにも SPA の HTML を返す。 */
export const router = createRouter({
  routeTree,
  defaultErrorComponent: ScreenErrorPage,
  // 知らないパスは、どの枠の下でも、ルートの「見つかりません」の画面にする。
  // 既定(fuzzy)では、子を持つ枠(設定のタブなど)が、枠を出したまま、ライブラリの英語の文を本文に描く。
  notFoundMode: "root",
  // 読み直しが終わるまで、前の画面を出したまま待つ(docs/ui/principles.md の「ちらつかせない」)。
  defaultStaleReloadMode: "blocking",
  scrollRestoration: true,
  // 読み直した中身が前と同じなら、前の値をそのまま使う。値が変わらないので、画面は描き直されない。
  // 切ると、変わらない説明や一覧まで5秒ごとに組み立て直し、その間、スクロールが引っかかる(docs/development/frontend.md)。
  defaultStructuralSharing: true,
});
// どの画面の `router.invalidate()` も、変えた後のデータを読むようにする。
router.invalidate = createFreshInvalidate(router);

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
