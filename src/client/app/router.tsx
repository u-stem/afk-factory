import {
  createRootRoute,
  createRoute,
  createRouter,
  linkOptions,
  Navigate,
  notFound,
  Outlet,
  redirect,
  useMatch,
  useRouterState,
} from "@tanstack/react-router";
import { useState } from "react";

import { AddWindowPage } from "@/client/app/add-window-page";
import { AppShell } from "@/client/app/app-shell";
import {
  LoadFailurePage,
  ScreenErrorPage,
  ShellErrorPage,
} from "@/client/app/error-page";
import { MenuPage } from "@/client/app/menu-page";
import { NotFoundPage } from "@/client/app/not-found-page";
import { useShellSwitches } from "@/client/app/shell-switches";
import { WelcomeBackPage } from "@/client/app/welcome-back-page";
import { MacOnlyPage, useOnPhone } from "@/client/components/phone-mode";
import { fetchLastAway } from "@/client/features/away/api/away-api";
import { fetchDataLocation } from "@/client/features/data-location/api/data-location-api";
import { LiveDataLocationGroup } from "@/client/features/data-location/components/live-data-location-group";
import { DockerSettings } from "@/client/features/docker/components/docker-settings";
import { DocPageView } from "@/client/features/docs/components/doc-page-view";
import { DocsFrame } from "@/client/features/docs/components/docs-frame";
import {
  findDocPage,
  FIRST_DOC_SLUG,
} from "@/client/features/docs/lib/doc-pages";
import { fetchFactory } from "@/client/features/factory/api/factory-api";
import { CanceledWorkDaysRow } from "@/client/features/factory/components/canceled-work-days-row";
import { GitHubSettings } from "@/client/features/factory/components/github-settings";
import { GithubSyncButton } from "@/client/features/factory/components/github-sync-button";
import { GithubSyncPull } from "@/client/features/factory/components/github-sync-pull";
import { LimitSettings } from "@/client/features/factory/components/limit-settings";
import { McpDelegationGroup } from "@/client/features/factory/components/mcp-delegation-group";
import { ReviewSettings } from "@/client/features/factory/components/review-settings";
import { UpdateGroup } from "@/client/features/factory/components/update-group";
import { WorkSettings } from "@/client/features/factory/components/work-settings";
import { fetchPhones } from "@/client/features/phones/api/phones-api";
import { PhoneNotificationsGroup } from "@/client/features/phones/components/phone-notifications-group";
import { PhoneSettings } from "@/client/features/phones/components/phone-settings";
import {
  fetchAllScheduledChecks,
  fetchProduct,
  fetchProducts,
  fetchScheduledChecks,
} from "@/client/features/products/api/products-api";
import { ProductSettingsLink } from "@/client/features/products/components/product-settings-link";
import { ProductSettingsPage } from "@/client/features/products/components/product-settings-page";
import { ScheduledCheckPage } from "@/client/features/products/components/scheduled-check-page";
import { ScheduledChecksPage } from "@/client/features/products/components/scheduled-checks-page";
import { useProductActions } from "@/client/features/products/hooks/use-product-actions";
import {
  loadedItems,
  toProductList,
} from "@/client/features/products/lib/product-list";
import { productHistoryTitle } from "@/client/features/products/lib/product-settings-title";
import {
  fetchProposal,
  fetchProposals,
} from "@/client/features/proposals/api/proposals-api";
import { ProposalPage } from "@/client/features/proposals/components/proposal-page";
import { ProposalsPage } from "@/client/features/proposals/components/proposals-page";
import { parseProposalNumber } from "@/client/features/proposals/lib/proposal-path";
import { GeneralSettings } from "@/client/features/settings/components/general-settings";
import { McpSettings } from "@/client/features/settings/components/mcp-settings";
import { NotificationsGroup } from "@/client/features/settings/components/notifications-group";
import {
  type SettingsLinks,
  SettingsListPage,
} from "@/client/features/settings/components/settings-nav";
import { SettingsPage } from "@/client/features/settings/components/settings-page";
import {
  SETTINGS_VIEWS,
  type SettingsView,
} from "@/client/features/settings/lib/settings-pages";
import { fetchAuditCounts } from "@/client/features/stats/api/audit-api";
import { fetchRunRepositories } from "@/client/features/stats/api/run-repositories-api";
import {
  fetchStatsCached,
  type Stats,
} from "@/client/features/stats/api/stats-api";
import { CostSections } from "@/client/features/stats/components/cost-sections";
import { FailureSections } from "@/client/features/stats/components/failure-sections";
import { FailureSurgeNotice } from "@/client/features/stats/components/failure-surge-notice";
import { OverviewSummaries } from "@/client/features/stats/components/overview-summaries";
import { QualitySections } from "@/client/features/stats/components/quality-sections";
import { ScopeSelects } from "@/client/features/stats/components/scope-selects";
import { SectionLink } from "@/client/features/stats/components/section-link";
import { StatsBody } from "@/client/features/stats/components/stats-body";
import { StatsPage } from "@/client/features/stats/components/stats-page";
import { StatsSkeleton } from "@/client/features/stats/components/stats-skeleton";
import { StopReasonRows } from "@/client/features/stats/components/stop-reason-rows";
import type { ChangeSplit } from "@/client/features/stats/lib/change-breakdown";
import type { TrendMetricId } from "@/client/features/stats/lib/stats-chart";
import {
  DEFAULT_STATS_CONDITION,
  readStatsSearch,
  type StatsCondition,
  statsConditionKey,
  statsConditionOf,
  statsRange,
} from "@/client/features/stats/lib/stats-period";
import {
  productOptions,
  repositoryOptions,
} from "@/client/features/stats/lib/stats-scope";
import {
  activeStatsTab,
  statsConditionNavigation,
  type StatsTab,
  statsTabLink,
  type StatsView,
  targetStatsView,
} from "@/client/features/stats/lib/stats-tabs";
import { fetchSavedFilters } from "@/client/features/work-items/api/saved-filters-api";
import {
  fetchCiFileContent,
  fetchCiFiles,
  fetchFinishedWorks,
  fetchLeftoverIssues,
  fetchOpenMatches,
  fetchRepositorySetups,
  fetchRunLog,
  fetchRuns,
  fetchWorkItem,
  fetchWorkItems,
} from "@/client/features/work-items/api/work-items-api";
import { HistoryPage } from "@/client/features/work-items/components/history-page";
import {
  WorkItemDetailPage,
  type WorkLogData,
} from "@/client/features/work-items/components/work-item-detail-page";
import { WorkListPage } from "@/client/features/work-items/components/work-list-page";
import { createCiFilesLoader } from "@/client/features/work-items/lib/ci-files-loader";
import { leavesResult } from "@/client/features/work-items/lib/investigation-result";
import { leftoverIssuesOf } from "@/client/features/work-items/lib/issue-leftover";
import { RECENT_COUNT } from "@/client/features/work-items/lib/list-sections";
import { resultOrRunsTab } from "@/client/features/work-items/lib/result-or-runs-tab";
import type { FilterChoice } from "@/client/features/work-items/lib/saved-filter";
import {
  defaultFilterOf,
  filterInUrl,
  finishedFilterOf,
  readFilter,
  type WorkFilter,
} from "@/client/features/work-items/lib/work-filter";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import {
  DONE_PAGE_SIZE,
  parseDoneLimit,
} from "@/client/features/work-items/lib/work-item-views";
import {
  parseLogAt,
  parseLogRun,
  selectLogRun,
} from "@/client/features/work-items/lib/work-log";
import { useLoadedAhead } from "@/client/hooks/use-loaded-ahead";
import { PENDING_DELAY_MS } from "@/client/hooks/use-pending-delay";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { apiChanges } from "@/client/lib/api-fetch";
import { liveDestination } from "@/client/lib/audit-item-destination";
import { createFreshInvalidate } from "@/client/lib/fresh-invalidate";
import { createKeptScreens } from "@/client/lib/kept-screens";
import {
  createLastGoodLoader,
  createReloadSafeLoader,
  type LoadCause,
} from "@/client/lib/last-good-loader";
import type { ListView } from "@/client/lib/list-paths";
import {
  failureAsValue,
  loadedFailure,
  loadedValue,
  LoadFailure,
} from "@/client/lib/load-failure";
import { createLoadedAhead } from "@/client/lib/loaded-ahead";
import { startSurfaceHistory } from "@/client/lib/phone-back";
import { isPhoneEntry } from "@/client/lib/phone-entry";
import { parseSettingsRepository } from "@/client/lib/product-settings-path";
import { createReachableRetry } from "@/client/lib/reachable-retry";
import { createScreenMoves } from "@/client/lib/screen-moves";
import { createSourceStale, markStale } from "@/client/lib/stale-data";
import { STATS_TAB_PATHS } from "@/client/lib/stats-path";
import type { WorkLog } from "@/shared/api-types";
import {
  SCHEDULED_CHECKS_PATH,
  scheduledCheckPageId,
} from "@/shared/scheduled-check-path";
import { serverVersionText } from "@/shared/version-text";
import { hasDescription } from "@/shared/work-item-description";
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
// 保存したフィルター。4つの一覧の画面が使う。読めなくても、一覧はそのまま出す。
const loadSavedFilters = createLastGoodLoader(fetchSavedFilters);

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
// サーバーが答えた失敗で画面を開けないときと、タスクやプロダクトがない(404)ときは、エラーの画面と「見つかりません」の画面にする。
// `isMissing` は、読めた値が「タスクがない」(404)の答えかを決める。ない答えは、覚えた値を捨てる。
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

// `keptScreens` が包む loader が、ルーターの引数のうち使うもの。
type ScreenLoad = {
  readonly cause: LoadCause;
  readonly route: { readonly id: string };
  readonly abortController: AbortController;
};

// 開く前に読んでおくときの、loader の引数。
function aheadOf(routeId: string): ScreenLoad {
  return {
    cause: "preload",
    route: { id: routeId },
    abortController: new AbortController(),
  };
}

// デバイスでは、「タスク」と「統計」を、前に読めた内容ですぐ開き、裏で読み直す(docs/ui/principles.md の「前に読めた内容で開く画面」)。
const refreshSoon = () => void router.invalidate().catch(() => undefined);
const keptScreens = createKeptScreens({
  enabled: isPhoneEntry(window.location.hostname),
  changes: apiChanges,
  refresh: refreshSoon,
  now: Date.now,
});

// 画面は遅延読み込みにしない(docs/ui/principles.md の「ちらつかせない」)。
const rootRoute = createRootRoute({
  // 画面のデータを変えたら、`router.invalidate()` でこの4つも読み直す(docs/ui/principles.md の「画面のデータ」)。
  // 読み直しの途中で画面を移っても、移る先を待たせないよう、デバイスでは、前に読めた値で先へ進む(`keptScreens`)。
  loader: keptScreens.keep(async ({ route }: ScreenLoad) => {
    const [products, factory, setups, savedFilters] = await Promise.all([
      loadProducts(),
      loadFactory(),
      loadSetups(),
      loadSavedFilters(),
    ]);
    markStale(route.id, products.stale || factory.stale || savedFilters.stale);
    return {
      products: toProductList(products.value),
      factory: factory.value,
      setups: setups.value,
      savedFilters: savedFilters.value ?? [],
    };
  }),
  component: RootScreen,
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

// 入力だけの画面は、アプリの枠を出さずに描く。ほかの画面は、枠の中に描く。
function RootScreen() {
  return useIsDrawn("/add-item") ? <Outlet /> : <AppShell />;
}

// タスクの追加の入力だけを出す画面。読むものは、ルートの loader だけで足りる。
const addItemRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/add-item",
  component: AddWindowPage,
  // 枠がないので、画面全体の中央に置く版を使う。
  errorComponent: ShellErrorPage,
});

// フィルターの、URL の問い合わせ。`filter` は条件で、省くと画面の初めの絞り方(`defaultFilterOf`)になる。
// `saved` は、選んだ、保存したフィルターの ID。条件を変えても残し、上書きできるようにする。
type FilterSearch = {
  filter?: WorkFilter | undefined;
  saved?: string | undefined;
};

function filterSearchOf(
  { filter, savedId }: FilterChoice,
  view: ListView,
): FilterSearch {
  return { filter: filterInUrl(filter, view), saved: savedId };
}

function readFilterSearch(
  search: Record<string, unknown>,
  view: ListView,
): FilterSearch {
  const { filter, saved } = search;
  return {
    filter: filterInUrl(readFilter(filter), view),
    saved: typeof saved === "string" ? saved : undefined,
  };
}

// タスクの一覧の、URL の問い合わせ。
function validateListSearch(search: Record<string, unknown>): FilterSearch {
  return readFilterSearch(search, "open");
}

// タスクの一覧のルートの、全体とプロダクトで同じ設定。
const LIST_OPTIONS = {
  validateSearch: validateListSearch,
  loaderDeps: ({
    search,
  }: {
    search: ReturnType<typeof validateListSearch>;
  }) => ({ filter: search.filter ?? defaultFilterOf("open") }),
} as const;

// 履歴の、URL の問い合わせ。`limit` は「さらに表示」で増やした件数で、省くと最初の件数で読む。
// 件数も、フィルターも URL に置き、読み込み直しと「戻る」と5秒ごとの読み直しで、同じものを読む。
// 読めない値でも、キーを undefined で返す。キーを省くと、ルーターが URL の元の値を残し、そのまま API に送ってしまうため。
function validateHistorySearch(
  search: Record<string, unknown>,
): FilterSearch & { limit?: number | undefined } {
  return {
    limit: parseDoneLimit(search["limit"]),
    ...readFilterSearch(search, "history"),
  };
}

// 履歴のルートの、全体とプロダクトで同じ設定。loader と部品は、読むものが違うので、それぞれが持つ。
const HISTORY_OPTIONS = {
  validateSearch: validateHistorySearch,
  loaderDeps: ({
    search,
  }: {
    search: ReturnType<typeof validateHistorySearch>;
  }) => ({
    limit: search.limit ?? DONE_PAGE_SIZE,
    filter: search.filter ?? defaultFilterOf("history"),
  }),
} as const;

// 一覧と履歴の中で、読むものを変える移動(「さらに表示」と、フィルター)。履歴は足さず、スクロールの位置も保つ。
const IN_PLACE_NAVIGATION = { replace: true, resetScroll: false } as const;

function fetchRecentWorks({ productId, filter }: ListQuery) {
  return fetchFinishedWorks({
    // 上の区切りにも並ぶ仕事は除いて並べる(`listSectionsOf`)ので、多めに読む。
    limit: RECENT_COUNT * 2,
    productId,
    filter: finishedFilterOf(filter),
  });
}

// 一覧で読むものを決める値。
type ListQuery = {
  readonly productId: string | undefined;
  readonly filter: WorkFilter;
};

const listQueryKey = ({ productId, filter }: ListQuery) =>
  `${productId ?? ""} ${JSON.stringify(filter)}`;

// フィルターに当たる、終わっていないタスク。絞っていなければ、尋ねない。
async function fetchMatches(filter: WorkFilter) {
  return filter.length === 0 ? undefined : fetchOpenMatches(filter);
}

// 元の Issue が残っているタスク。補う知らせなので、読めなくても投げず、一覧はそのまま出す。
// 読めなければ、最後に読めた値を出し、それを知らせる。一度も読めていなければ、残っているタスクがないときと同じ見た目になる。
const loadLastLeftoverIssues = createLastGoodLoader(fetchLeftoverIssues);
async function loadLeftoverIssues(
  routeId: string,
  report: (routeId: string, stale: boolean) => void,
) {
  const { value, stale } = await loadLastLeftoverIssues();
  report(routeId, stale);
  return value ?? [];
}

// タスクの一覧。終わっていないタスクと、最近終了したタスクと、元の Issue が残っているタスクを読む。
// 履歴とは別の画面にし、ルートの直下に並べる。「戻る」が、2つの画面を見分けられるようにするため(`screenKey`)。
const workItemsStale = createSourceStale(markStale);
const loadWorkItems = reloadSafe(
  () => fetchWorkItems(),
  undefined,
  undefined,
  workItemsStale("items"),
);
const loadRecentWorks = reloadSafe(
  fetchRecentWorks,
  listQueryKey,
  undefined,
  workItemsStale("recent"),
);
const loadMatches = reloadSafe(
  fetchMatches,
  JSON.stringify,
  undefined,
  workItemsStale("matches"),
);

const workItemsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  ...LIST_OPTIONS,
  loader: keptScreens.keep(
    async ({
      deps: { filter },
      ...context
    }: ScreenLoad & { readonly deps: { readonly filter: WorkFilter } }) => {
      const [list, recent, leftovers, matches] = await Promise.all([
        loadWorkItems(undefined, context),
        loadRecentWorks({ productId: undefined, filter }, context),
        loadLeftoverIssues(context.route.id, workItemsStale("leftovers")),
        loadMatches(filter, context),
      ]);
      return {
        ...list,
        recent: recent.works,
        leftovers,
        matches,
        caughtUp: true,
      };
    },
    {
      keyOf: ({ deps }) => JSON.stringify(deps.filter),
      whenKept: (list) => ({ ...list, caughtUp: false }),
      ahead: () => ({
        ...aheadOf("/"),
        deps: { filter: defaultFilterOf("open") },
      }),
    },
  ),
  component: WorkItemsRoute,
});

// 上の帯の右には、追加のボタンの左に、ラベルを付けた Issue と PR の「同期」を置く。
// 読むのはファクトリー全体の Issue と PR なので、プロダクトのページには置かない。
// 機能どうしは import しないので、枠が持つ同期と、ファクトリーの状態から取り出した値を、ここで渡す。
function WorkItemsRoute() {
  const { items, recent, leftovers, matches, doneCount, caughtUp } =
    workItemsRoute.useLoaderData<typeof router>();
  const { products, factory, savedFilters } =
    rootRoute.useLoaderData<typeof router>();
  const { filter } = workItemsRoute.useLoaderDeps<typeof router>();
  const { saved: savedId } = workItemsRoute.useSearch<typeof router>();
  const navigate = workItemsRoute.useNavigate();
  const { githubSync } = useShellSwitches();
  return (
    <WorkListPage
      title="タスク"
      toolbar={
        githubSync.available ? (
          <GithubSyncButton sync={githubSync} />
        ) : undefined
      }
      pullArea={
        githubSync.available ? <GithubSyncPull sync={githubSync} /> : undefined
      }
      history={linkOptions({
        to: "/history",
        search: historySearchOf(filter),
      })}
      items={items}
      recent={recent}
      leftovers={leftovers}
      finishedCount={doneCount}
      products={loadedItems(products)}
      productId={undefined}
      matches={matches}
      filtering={{
        shown: { filter, savedId },
        saved: savedFilters,
        products: loadedItems(products),
        onChange: (next) => {
          void navigate({
            ...IN_PLACE_NAVIGATION,
            search: filterSearchOf(next, "open"),
          });
        },
      }}
      fixLimit={factory?.fixLimit}
      factory={sectionFactory(factory)}
      caughtUp={caughtUp}
    />
  );
}

// 一覧の絞り方を引き継いで、履歴を開く問い合わせ。「最近終了したもの」の続きが並ぶようにする。
function historySearchOf(filter: WorkFilter) {
  return { filter: filterInUrl(finishedFilterOf(filter), "history") };
}

const loadHistoryWorks = reloadSafe(
  (query: { limit: number; filter: WorkFilter }) =>
    fetchFinishedWorks({ ...query, productId: undefined }),
  (query) => `${query.limit} ${JSON.stringify(query.filter)}`,
  undefined,
  workItemsStale("history"),
);

// 終わったタスクの数と、終わっていないサブタスクの状態は、一覧の応答だけが持つので、履歴も一覧を読む。
const historyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/history",
  ...HISTORY_OPTIONS,
  loader: async ({ deps, ...context }) => {
    const [list, page] = await Promise.all([
      loadWorkItems(undefined, context),
      loadHistoryWorks(deps, context),
    ]);
    return { ...page, openItems: list.items, finishedCount: list.doneCount };
  },
  component: HistoryRoute,
});

function HistoryRoute() {
  const { works, openItems, hasMore, finishedCount } =
    historyRoute.useLoaderData<typeof router>();
  const { products, factory, savedFilters } =
    rootRoute.useLoaderData<typeof router>();
  const { limit, filter } = historyRoute.useLoaderDeps<typeof router>();
  const { saved: savedId } = historyRoute.useSearch<typeof router>();
  const navigate = historyRoute.useNavigate();
  return (
    <HistoryPage
      title="履歴"
      back={WORK_ITEMS_SCREEN}
      works={works}
      openItems={openItems}
      finishedCount={finishedCount}
      fixLimit={factory?.fixLimit}
      products={loadedItems(products)}
      productId={undefined}
      filtering={{
        shown: { filter, savedId },
        saved: savedFilters,
        products: loadedItems(products),
        onChange: (next) => {
          // 件数は、最初の件数に戻す。
          void navigate({
            ...IN_PLACE_NAVIGATION,
            search: filterSearchOf(next, "history"),
          });
        },
      }}
      limit={limit}
      hasMore={hasMore}
      onShowMore={(next) => {
        void navigate({
          ...IN_PLACE_NAVIGATION,
          search: (previous) => ({ ...previous, limit: next }),
        });
      }}
    />
  );
}

const WORK_ITEMS_SCREEN = { title: "タスク", href: "/" } as const;

// 前にタブだった4つのパス。しおりと、入れたままの通知が開くので、今の画面へ、履歴を置き換えて移す。
const OLD_LIST_PATHS = ["attention", "auto", "held"] as const;
const oldListRoutes = OLD_LIST_PATHS.map((path) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path: `/${path}`,
    beforeLoad: () => {
      throw redirect({ to: "/", replace: true });
    },
  }),
);
const oldHistoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/done",
  validateSearch: validateHistorySearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/history", search, replace: true });
  },
});
const oldProductListRoutes = OLD_LIST_PATHS.map((path) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path: `/products/$id/${path}`,
    beforeLoad: ({ params }) => {
      throw redirect({ to: "/products/$id", params, replace: true });
    },
  }),
);
const oldProductHistoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/products/$id/done",
  validateSearch: validateHistorySearch,
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: "/products/$id/history",
      params,
      search,
      replace: true,
    });
  },
});

// 止めた実行の CI のファイルと、開いて出す差分の中身を読む。タスクの詳細の loader が、タスクと実行を読んだ後に使う。
const ciFilesLoader = createCiFilesLoader({
  list: fetchCiFiles,
  content: fetchCiFileContent,
});

// タスクの詳細の枠。見出し、タブ、属性の欄、上の帯の操作を持ち、タブ(説明、結果、状況、作業ログ)の本文も描く。
// タブを子のルートにして、タブを移っても枠を作り直さない(docs/ui/detail.md の「詳細の実行の情報」)。
// 結果のタブは、調査とレビューのタスクだけが持つ。ほかの種別のタスクで開いたときは、存在しないパスと同じ 404 の画面にする。
// 説明のタブは、レビューと監査のタスクだけが持たない。開いたときは、別のタブへ移る(`workItemDescriptionRoute`)。
// 子のルートは、どのタブかを URL で表すだけで、描くものは持たない。説明、結果、状況のタブは、この枠が読んだタスクと実行を使うため、読むものも持たない。
// 作業ログのタブだけは、実行1つ分のログを、自分の loader で読む(`workItemLogRoute`)。ほかのタブを開いたときは、読まない。
// スマホの幅でだけ、隣の「状況」に着いたときに、先に1回読む(`logsAhead`)。
// タスクと実行は、並べて読む。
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

// 実行がまだない、作業ログのタブに出すもの。
const NO_LOG: WorkLogData = { runId: null, log: null };
// 隣の「状況」を開いている間に、先に読んだ作業ログ。鍵は、実行の ID である。
const logsAhead = createLoadedAhead<WorkLog | undefined>({
  changes: apiChanges,
  refresh: refreshSoon,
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
  // 作業ログのタブが初めに見せるのは、いちばん新しい実行である。新しい実行が始まったら、読み直す。
  const latestRunId = runs[0]?.id;
  const logAhead = useLoadedAhead(
    usePhoneWidth() && onRuns ? latestRunId : undefined,
    async (runId): Promise<WorkLogData | null> => {
      const log = await logsAhead.read(runId, () =>
        fetchRunLog(item.id, runId),
      );
      return log === undefined ? null : { runId, log };
    },
  );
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
      workLog={
        logMatch?.loaderData ??
        (latestRunId === undefined ? NO_LOG : (logAhead ?? null))
      }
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

// レビューと監査のタスクは、説明を持たないので、結果か状況のタブへ、履歴を置き換えて移る。
// タスクは、親の loader が読んだものを使う。親が読めていないときは、親のエラーの画面が出るので、移らない。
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
// タスクと実行は、親の loader が読んだものを使う。ない実行(`run` が、このタスクの実行にないとき)は、存在しないパスと同じ 404 の画面にする。
const loadWorkLog = reloadSafe(
  // 隣のタブで先に読んだものがあれば、それを使う。
  async (input: { id: string; runId: string }) =>
    logsAhead.take(input.runId) ?? fetchRunLog(input.id, input.runId),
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
    if (selection.kind === "none") return NO_LOG;
    const runId = selection.run.id;
    const log = await loadWorkLog({ id: params.id, runId }, context);
    // 読む間に、タスクか実行が消されたときも、同じにする。
    if (log === undefined) throw notFound();
    return { runId, log };
  },
});

// 期間の数字は、期間の終わり(今日)を、読むたびに決める。日付をまたいで開いたままでも、次の読み直しで今日になる。
// 絞り込みは、URL の値のまま送る。
const statsQueryOf = ({ period, product, repository }: StatsCondition) => ({
  ...statsRange(period, Date.now()),
  product,
  repository,
});
const loadStats = reloadSafe(
  (condition: StatsCondition) => fetchStatsCached(statsQueryOf(condition)),
  statsConditionKey,
);

// 期間と絞り込みごとに読む loader の引数。
type StatsLoad = ScreenLoad & { readonly deps: StatsCondition };

const statsKeyOf = ({ deps }: StatsLoad): string => statsConditionKey(deps);

// 統計の画面の枠。見出し、絞り込みと期間の選択欄、タブと、タブの本文を描く。
// 本文を枠が描くのは、スマホの幅で、隣のタブの分も用意するためである(`TabBodies`)。タブのルートは、どのタブかを URL で表し、要るものを読むだけで、描くものは持たない。
// 数字を待つ間の骨組みと、読めなかったときの画面も、枠が描く。1回の描画で入れ替えるためである。
// `Outlet` には、何も出ない。置くのは、ルーターに、骨組みを残す時間(`SKELETON_TIMING`)を数えさせるためである。
// タブ(`STATS_TAB_PATHS`)を子のルートにして、タブを移っても枠を作り直さない。
// 数字は、間に挟んだルート(`statsDataRoute`)が読む。枠は読むものがないので、数字を待たずに出せる。
// URL の問い合わせ(`readStatsSearch`)は、枠が持つ。どのタブも、同じ期間と絞り込みを見る。
const statsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/stats",
  validateSearch: readStatsSearch,
  loaderDeps: ({ search }) => statsConditionOf(search),
  component: StatsRoute,
});

// タブのルートと、数字を待つ間のルートの描くもの。どれも枠が描くので、何も出さない。
const drawnByFrame = () => null;

// 骨組みを出し始めるまでの待ちと、出したら残す時間。残すのは、一瞬で消えて、ちらついて見えるのを防ぐため。
// ルーターは、`pendingComponent` があるルートだけを、読み終える前に開く。描くのは枠なので、中身は空にする。
// ここに骨組みを描かせると、数字とは別の描画で消えるので、数字が骨組みの下に出てから、跳び上がる。
const SKELETON_TIMING = {
  pendingComponent: drawnByFrame,
  pendingMs: PENDING_DELAY_MS,
  pendingMinMs: 400,
} as const;

// 統計の数字を読むルート。URL には出ない。
// 数字は、ここで1回だけ読む。どのタブも、同じ数字を、別の組で見せる。タブを移っても、数字を読み直さない。
// 「品質」のタブだけは、期間の監査の数を、自分の loader で足して読む(`statsQualityRoute`)。
// デバイスでは、前に読めた期間と絞り込みなら、その数字で先に開く(`keptScreens`)。開く前には、絞らない既定の期間だけを読んでおく。
const statsDataRoute = createRoute({
  getParentRoute: () => statsRoute,
  id: "data",
  loaderDeps: ({ search }) => statsConditionOf(search),
  loader: failureAsValue(
    keptScreens.keep((context: StatsLoad) => loadStats(context.deps, context), {
      keyOf: statsKeyOf,
      ahead: () => ({
        ...aheadOf("/stats/data"),
        deps: DEFAULT_STATS_CONDITION,
      }),
    }),
  ),
  // 読めなかった後に、統計の中の別のタブへ移ったら(上の知らせの「内訳を開く」など)、読み直す。
  // ルーターは、投げられた失敗なら読み直すが、値で返した失敗は、読めたものとして使い回すためである。ほかのときは、ルーターの決め方に任せる(undefined)。
  shouldReload: (): true | undefined =>
    router.state.matches.some(
      ({ routeId, loaderData }) =>
        routeId === "/stats/data" && loaderData instanceof LoadFailure,
    ) || undefined,
  ...SKELETON_TIMING,
});

// タブごとの行き先。今の期間と絞り込みを引き継ぐ(`statsTabLink`)。タブの並びと、「概要」の「詳しく見る」が使う。
// 問い合わせは関数で渡し、押したときに決める(`targetStatsView`)。
function statsLinks(drawn: StatsView) {
  const linkTo = <T extends StatsTab>(tab: T) => ({
    to: STATS_TAB_PATHS[tab],
    search: () =>
      statsTabLink(tab, targetStatsView(router.latestLocation, drawn).condition)
        .search,
  });
  return {
    overview: linkOptions(linkTo("overview")),
    quality: linkOptions(linkTo("quality")),
    costs: linkOptions(linkTo("costs")),
    failures: linkOptions(linkTo("failures")),
  };
}

// 描いているタブ。位置ではなく描いているマッチで決める(移る先の読み込みを待つ間は、前のタブの本文が出ているため)。
function useStatsTab(): StatsTab {
  return activeStatsTab({
    quality: useIsDrawn(statsQualityRoute.id),
    costs: useIsDrawn(statsCostsRoute.id),
    failures: useIsDrawn(statsFailuresRoute.id),
  });
}

function StatsRoute() {
  // 選択欄も数字も、ルーターが確定した条件から描く。選んだ値をすぐ見せると、読み終えるまで、前の数字が新しい条件のものに見えるため。
  const condition = statsRoute.useLoaderDeps<typeof router>();
  const { products } = rootRoute.useLoaderData<typeof router>();
  const navigate = statsRoute.useNavigate();
  const tab = useStatsTab();
  // 読めなかったことは、例外を持つので、前の値との共有(`defaultStructuralSharing`)を切って選ぶ。同じ結果の間は、同じものを返すので、描き直しは増えない。
  const stats = useMatch({
    from: statsDataRoute.id,
    shouldThrow: false,
    select: (match) => loadedValue(match),
  });
  const statsFailure = useMatch({
    from: statsDataRoute.id,
    shouldThrow: false,
    structuralSharing: false,
    select: loadedFailure,
  });
  const audits = useMatch({
    from: statsQualityRoute.id,
    shouldThrow: false,
    select: (match) => loadedValue(match),
  });
  const auditsFailure = useMatch({
    from: statsQualityRoute.id,
    shouldThrow: false,
    structuralSharing: false,
    select: loadedFailure,
  });
  const nextAudits = useLoadedAhead(
    usePhoneWidth() && (tab === "overview" || tab === "costs")
      ? statsConditionKey(condition)
      : undefined,
    // 開くときと同じ loader で読む。デバイスでは、そこが覚えて、開くときに同じ数を先に返す(`keptScreens`)。
    () => loadAuditsOf({ ...aheadOf(statsQualityRoute.id), deps: condition }),
  );
  // 記録にあるリポジトリ。枠を開いたときに1回だけ、数字とは別に読む。数字の表示を待たせず、読めなくても数字を隠さないため。
  // 鍵は変わらないので、読み直しでは読まない。読めなければ、次に統計を開いたときに読む。
  const recorded = useLoadedAhead("run-repositories", fetchRunRepositories);
  // 数字を読めなかったときは、枠を出さず、エラーの画面だけにする。エラーの画面は、自分の見出しを持つため。
  if (statsFailure !== undefined) {
    return (
      <LoadFailurePage failure={statsFailure} routeId={statsDataRoute.id} />
    );
  }
  const change = (next: Partial<StatsCondition>) => {
    const target = targetStatsView(router.latestLocation, { tab, condition });
    void navigate(
      statsConditionNavigation(target.tab, { ...target.condition, ...next }),
    );
  };
  // 読めていないことを、空の一覧と分けて渡す。消したプロダクトと、名前を読めないプロダクトを見分けるため。
  const listed = products.status === "loaded" ? products.items : undefined;
  return (
    <StatsPage
      scope={
        <ScopeSelects
          products={productOptions(listed, condition.product)}
          repositories={repositoryOptions(
            listed,
            recorded,
            condition.repository,
          )}
          product={condition.product}
          repository={condition.repository}
          onChangeProduct={(product) => change({ product })}
          onChangeRepository={(repository) => change({ repository })}
        />
      }
      period={condition.period}
      tab={tab}
      links={statsLinks({ tab, condition })}
      onChangePeriod={(period) => change({ period })}
      body={(name) => (
        <StatsTabBody
          tab={name}
          condition={condition}
          stats={stats}
          audits={audits ?? nextAudits}
          auditsFailure={auditsFailure}
        />
      )}
    >
      <Outlet />
    </StatsPage>
  );
}

// 数字を待つ間の本文。見せているタブでは、待ちが続いたときだけ出る(`SKELETON_TIMING`)。
function StatsLoading({
  tab,
  condition,
  chosen,
}: {
  tab: StatsTab;
  condition: StatsCondition;
  chosen: TrendMetricId | undefined;
}) {
  return (
    <>
      {tab === "failures" && <StatsSurgeNotice />}
      <StatsSkeleton tab={tab} condition={condition} chosen={chosen} />
    </>
  );
}

// `/stats` は、タブを決める前の根で、開いたままにならない。「概要」のタブへ、履歴を置き換えて移る。
// 期間と絞り込みは引き継ぐ。読み込みの前に移るので、枠の数字は、移った先で1回だけ読む。
const statsIndexRoute = createRoute({
  getParentRoute: () => statsRoute,
  path: "/",
  beforeLoad: ({ search }) => {
    throw redirect({
      ...statsTabLink("overview", statsConditionOf(search)),
      replace: true,
    });
  },
});

type AuditCounts = Awaited<ReturnType<typeof fetchAuditCounts>>;

// 統計のタブの本文。数字を読めるまでは、骨組みを描く。同じ部品で描くのは、1回の描画で入れ替えるため。
// 隣のタブでも、骨組みを見せる。払ったときに、何もない面が入ってくるのを避けるため。
// 監査の数を読めなかったときは、「品質」の本文の代わりに、エラーの画面を出す。
function StatsTabBody({
  tab,
  condition,
  stats,
  audits,
  auditsFailure,
}: {
  tab: StatsTab;
  condition: StatsCondition;
  stats: Stats | undefined;
  audits: AuditCounts | undefined;
  auditsFailure: LoadFailure | undefined;
}) {
  const { factory } = rootRoute.useLoaderData<typeof router>();
  // 利用者の選び。期間や絞り込みを替えても残り、タブを移ると、本文が外れるので、先頭に戻る。URL には書かない。
  // 数字だけを描く部品に持たせると、読み込みが長引いて骨組みに替わったときに、消える。
  const [metric, chooseMetric] = useState<TrendMetricId>();
  const [split, chooseSplit] = useState<ChangeSplit>("size");
  const loading = (
    <StatsLoading tab={tab} condition={condition} chosen={metric} />
  );
  if (stats === undefined) return loading;
  const { metrics, scope } = stats;
  const body = {
    tab,
    stats,
    chosen: metric,
    onChoose: chooseMetric,
  };
  switch (tab) {
    case "overview":
      return (
        <StatsBody {...body}>
          <OverviewSummaries
            metrics={metrics}
            scope={scope}
            links={statsLinks({ tab, condition })}
          />
        </StatsBody>
      );
    case "quality":
      if (auditsFailure !== undefined) {
        return (
          <LoadFailurePage
            failure={auditsFailure}
            routeId={statsQualityRoute.id}
          />
        );
      }
      return audits === undefined ? (
        loading
      ) : (
        <StatsBody {...body}>
          <QualitySections
            metrics={metrics}
            audits={audits}
            // ファクトリーの状態を読めていないときは、切とは言わない。
            auditsEnabled={factory?.settings.mergedAudit !== false}
            split={split}
            onChooseSplit={chooseSplit}
            proposalsLink={
              // 提案は、期間でもプロダクトでも絞らないので、どれも引き継がない。
              <SectionLink
                link={linkOptions({ to: "/proposals" })}
                text="監査の提案を見る"
                arrivalFocus="/proposals"
              />
            }
          />
        </StatsBody>
      );
    case "costs":
      return (
        <StatsBody {...body}>
          <CostSections metrics={metrics} />
        </StatsBody>
      );
    case "failures":
      return (
        <>
          <StatsSurgeNotice />
          <StatsBody {...body}>
            <FailureSections
              metrics={metrics}
              scope={scope}
              now={new Date()}
              ReasonRows={StopReasonRows}
            />
          </StatsBody>
        </>
      );
  }
}

const statsOverviewRoute = createRoute({
  getParentRoute: () => statsDataRoute,
  path: "overview",
  component: drawnByFrame,
});

// 監査の数は、毎回読む。同じ範囲を使い回さない(統計の数字の `fetchStatsCached` とは違う)。
// 読むのは、「品質」のタブを開いている間と、スマホの幅で隣のタブに着いたときだけで、1回の問い合わせである。
// デバイスでは、前に読めた数で先に開き、裏で読み直す(`keptScreens`)。
// 範囲は、統計の数字と同じ両端の日付と絞り込みで決める。
const loadAudits = reloadSafe(
  (condition: StatsCondition) => fetchAuditCounts(statsQueryOf(condition)),
  statsConditionKey,
);
const loadAuditsOf = keptScreens.keep(
  (context: StatsLoad) => loadAudits(context.deps, context),
  { keyOf: statsKeyOf },
);

const statsQualityRoute = createRoute({
  getParentRoute: () => statsDataRoute,
  path: "quality",
  loaderDeps: ({ search }) => statsConditionOf(search),
  loader: failureAsValue(loadAuditsOf),
  component: drawnByFrame,
  ...SKELETON_TIMING,
});

const statsCostsRoute = createRoute({
  getParentRoute: () => statsDataRoute,
  path: "costs",
  component: drawnByFrame,
});

// 内部エラーが急に増えたときの知らせ。最上位のルートが読んだものなので、数字を待つ間も出せる。
function StatsSurgeNotice() {
  const { factory } = rootRoute.useLoaderData<typeof router>();
  const surge = factory?.attention.find(
    (entry) => entry.kind === "internal_error_surge",
  );
  return surge === undefined ? null : (
    <FailureSurgeNotice startedAt={surge.startedAt} now={new Date()} />
  );
}

const statsFailuresRoute = createRoute({
  getParentRoute: () => statsDataRoute,
  path: "failures",
  component: drawnByFrame,
});

// 提案の画面。期間で絞らず、すべての期間の案を読む。
// 画面を開くたびと、読み直しのたびに、毎回読む。扱いを変えた直後の読み直しで、前の扱いを返さないため。
// 読み直しに失敗したときは、最後に読めた内容を出し続け、知らせはこの画面のルートにだけ付く(`reloadSafe`)。
// 開くときに、サーバーが失敗を答えたら、この画面のエラーの画面になり、そこから読み直せる。
const loadProposals = reloadSafe(() => fetchProposals());
// 提案1つの詳細。読み直しと、使い回さないことは、一覧と同じである。
const loadProposal = reloadSafe(
  fetchProposal,
  String,
  (proposal) => proposal === undefined,
);

// スマホの下の帯の「メニュー」が開く画面。並べるものは、どれも枠とルートの loader が持つので、読むものはない。
// 広い幅ではサイドバーが同じものを持つので、開く入口を置かない。URL で開けば、同じ画面を出す。
const menuRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/menu",
  component: MenuRoute,
});

function MenuRoute() {
  const { products, factory } = rootRoute.useLoaderData<typeof router>();
  const { autoRun, startAway, addProduct, retryProducts } = useShellSwitches();
  return (
    <MenuPage
      products={products}
      autoRun={autoRun}
      onStartAway={startAway}
      onAddProduct={addProduct}
      onRetryProducts={retryProducts}
      serverVersion={
        factory === null ? null : serverVersionText(factory.version)
      }
    />
  );
}

const proposalsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/proposals",
  loader: (context) => loadProposals(undefined, context),
  component: ProposalsRoute,
});

function ProposalsRoute() {
  const { factory, products } = rootRoute.useLoaderData<typeof router>();
  return (
    <ProposalsPage
      {...proposalsRoute.useLoaderData<typeof router>()}
      // ファクトリーの状態を読めていないときは、切とも、行き先がないとも言わない。
      enabled={factory?.settings.mergedAudit !== false}
      hasDestination={
        factory === null ||
        liveDestination(
          factory.settings.auditItemDestination,
          loadedItems(products),
        ) !== undefined
      }
    />
  );
}

const proposalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/proposals/$number",
  loader: async ({ params, ...context }) => {
    const number = parseProposalNumber(params.number);
    const proposal =
      number === undefined ? undefined : await loadProposal(number, context);
    // ない番号は、存在しないパスと同じ 404 の画面にする。
    if (proposal === undefined) throw notFound();
    return { proposal };
  },
  component: ProposalRoute,
});

function ProposalRoute() {
  return (
    <ProposalPage
      proposal={proposalRoute.useLoaderData<typeof router>().proposal}
      now={new Date()}
    />
  );
}

// 点検の一覧と詳細。どちらも、すべてのプロダクトの行を1回で読む。
// 読み直しに失敗したときは、最後に読めた内容を出し続け、知らせはこの画面のルートにだけ付く(`reloadSafe`)。
const loadScheduledChecks = reloadSafe(() => fetchAllScheduledChecks());

const scheduledChecksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: SCHEDULED_CHECKS_PATH,
  loader: (context) => loadScheduledChecks(undefined, context),
  component: ScheduledChecksRoute,
});

function ScheduledChecksRoute() {
  return (
    <ScheduledChecksPage
      rows={scheduledChecksRoute.useLoaderData<typeof router>()}
      products={loadedItems(rootRoute.useLoaderData<typeof router>().products)}
    />
  );
}

const scheduledCheckRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/scheduled-checks/$id",
  loader: async ({ params, ...context }) => {
    const rows = await loadScheduledChecks(undefined, context);
    // ID から元の値には戻せないので、行ごとに作った ID と比べる。
    const check = rows.flatMap((row) => {
      if (row.name === null) return [];
      const { product, repository, name } = row;
      const id = scheduledCheckPageId({
        productId: product.id,
        repository: repository.fullName,
        name,
      });
      return id === params.id ? [{ ...row, name }] : [];
    })[0];
    // もうない点検は、存在しないパスと同じ 404 の画面にする。
    if (check === undefined) throw notFound();
    return { check };
  },
  component: ScheduledCheckRoute,
});

function ScheduledCheckRoute() {
  return (
    <ScheduledCheckPage
      check={scheduledCheckRoute.useLoaderData<typeof router>().check}
      products={loadedItems(rootRoute.useLoaderData<typeof router>().products)}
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

// 設定の目次だけの画面。スマホの幅だけで使う。
// ページの枠(`settingsRoute`)の子にはしない。「戻る」と、画面の切り替わりの動きが、目次とページを、別の画面として扱うため(`screenKey`)。
// ほかの幅では、目次がページの左にあるので、最初のページへ、履歴を置き換えて移る。開いたまま幅が広がったときも、同じである。
// 登録したデバイスは、「全般」しか持たないので、いつも移る。
const settingsListRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsListRoute,
});

function SettingsListRoute() {
  const phoneWidth = usePhoneWidth();
  const onPhone = useOnPhone();
  return phoneWidth && !onPhone ? (
    <SettingsListPage links={SETTINGS_LINKS} />
  ) : (
    <Navigate to="/settings/general" replace />
  );
}

const SETTINGS_LINKS: SettingsLinks = {
  general: {
    link: linkOptions({ to: "/settings/general" }),
    path: "/settings/general",
  },
  devices: {
    link: linkOptions({ to: "/settings/devices" }),
    path: "/settings/devices",
  },
  work: { link: linkOptions({ to: "/settings/work" }), path: "/settings/work" },
  review: {
    link: linkOptions({ to: "/settings/review" }),
    path: "/settings/review",
  },
  limits: {
    link: linkOptions({ to: "/settings/limits" }),
    path: "/settings/limits",
  },
  github: {
    link: linkOptions({ to: "/settings/github" }),
    path: "/settings/github",
  },
  docker: {
    link: linkOptions({ to: "/settings/docker" }),
    path: "/settings/docker",
  },
  mcp: { link: linkOptions({ to: "/settings/mcp" }), path: "/settings/mcp" },
};

// 設定の画面のページの枠。目次を持ち、ページの本文を `Outlet` に描く。
// 8つのページを子のルートにして、ページを移っても枠を作り直さない。
// 子のルートは、どのページかを URL で表し、そのページの本文だけを描く。ファクトリーの状態は、ルートの loader が読んだものを使い、そのページだけが使うものは、子のルートの loader が読む。
// 枠の loader は、ファクトリーの状態を読み直す。「全般」の「更新」が、新しい版の状態を出すため。
// 根の loader は、設定へ移っただけでは動かないので、設定を開くたびに、ここで読む。読めなくても投げず、最後に読めた値を返す。
const loadSettingsFactory = createLastGoodLoader(fetchFactory);
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "settings-pages",
  loader: async ({ route }) => {
    const factory = await loadSettingsFactory();
    markStale(route.id, factory.stale);
    return { factory: factory.value };
  },
  component: SettingsRoute,
});

function SettingsRoute() {
  const onPhone = useOnPhone();
  // 描いているページ。位置ではなく描いているマッチで決める(移る先の読み込みを待つ間は、前のページの本文が出ているため)。
  const drawn: Readonly<Record<Exclude<SettingsView, "general">, boolean>> = {
    devices: useIsDrawn(settingsDevicesRoute.id),
    work: useIsDrawn(settingsWorkRoute.id),
    review: useIsDrawn(settingsReviewRoute.id),
    limits: useIsDrawn(settingsLimitsRoute.id),
    github: useIsDrawn(settingsGitHubRoute.id),
    docker: useIsDrawn(settingsDockerRoute.id),
    mcp: useIsDrawn(settingsMcpRoute.id),
  };
  const view =
    SETTINGS_VIEWS.find((each) => each !== "general" && drawn[each]) ??
    "general";
  if (onPhone && view !== "general") return <MacOnlyPage />;
  return (
    <SettingsPage view={view} links={SETTINGS_LINKS}>
      <Outlet />
    </SettingsPage>
  );
}

// デバイスの入口が断る読み出しを、デバイスの画面からは頼まない。loader は部品ではないので、`useOnPhone` は使えない。
function readOnMac<Value>(read: () => Promise<Value>): Promise<Value | null> {
  return isPhoneEntry(window.location.hostname)
    ? Promise.resolve(null)
    : read();
}

const settingsGeneralRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/settings/general",
  // データの場所は、このページだけが使うので、このページの loader が読む。読めなければ null にして、行を置かない。
  loader: async () => ({ dataLocation: await readOnMac(fetchDataLocation) }),
  component: SettingsGeneralRoute,
});

// 作業のフォルダを残している、中止の時刻を読む。読めなければ null。
async function readCanceledWorkAt(): Promise<readonly string[] | null> {
  return (await fetchDataLocation())?.canceledWorkAt ?? null;
}

function SettingsGeneralRoute() {
  // 機能どうしは import しないので、「データの場所」と、ファクトリーの状態から作る「更新」のまとまりは、app が渡す。読めていないときは、置かない。
  const { factory } = settingsRoute.useLoaderData<typeof router>();
  const { dataLocation } = settingsGeneralRoute.useLoaderData<typeof router>();
  const { notifications } = useShellSwitches();
  const onPhone = useOnPhone();
  return (
    <GeneralSettings>
      {onPhone ? (
        <PhoneNotificationsGroup />
      ) : (
        <NotificationsGroup notifications={notifications} />
      )}
      {factory !== null && !onPhone && (
        <UpdateGroup
          version={factory.version}
          update={factory.update}
          running={factory.running}
          autoUpdate={factory.settings.autoUpdate}
          autoUpdateIntervalHours={factory.settings.autoUpdateIntervalHours}
        />
      )}
      {dataLocation !== null && (
        <LiveDataLocationGroup location={dataLocation}>
          {factory !== null && (
            <CanceledWorkDaysRow
              current={factory.settings.canceledWorkDays}
              readCanceledAt={readCanceledWorkAt}
            />
          )}
        </LiveDataLocationGroup>
      )}
    </GeneralSettings>
  );
}

const settingsWorkRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/settings/work",
  component: SettingsWorkRoute,
});

function SettingsWorkRoute() {
  // 機能どうしは import しないので、ファクトリーの状態と、枠が持つ入切は app が渡す。
  const { keepAwake } = useShellSwitches();
  return (
    <WorkSettings
      factory={rootRoute.useLoaderData<typeof router>().factory}
      keepAwake={keepAwake}
    />
  );
}

const settingsReviewRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/settings/review",
  component: SettingsReviewRoute,
});

function SettingsReviewRoute() {
  const { pullRequestReview } = useShellSwitches();
  const { factory, products } = rootRoute.useLoaderData<typeof router>();
  return (
    <ReviewSettings
      factory={factory}
      products={loadedItems(products)}
      pullRequestReview={pullRequestReview}
    />
  );
}

const settingsLimitsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/settings/limits",
  component: SettingsLimitsRoute,
});

function SettingsLimitsRoute() {
  return (
    <LimitSettings factory={rootRoute.useLoaderData<typeof router>().factory} />
  );
}

const settingsGitHubRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/settings/github",
  component: SettingsGitHubRoute,
});

function SettingsGitHubRoute() {
  const { issueIntake } = useShellSwitches();
  return (
    <GitHubSettings
      factory={rootRoute.useLoaderData<typeof router>().factory}
      issueIntake={issueIntake}
    />
  );
}

const settingsDockerRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/settings/docker",
  component: DockerSettings,
});

const settingsMcpRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/settings/mcp",
  component: SettingsMcpRoute,
});

// 「任せる操作」はファクトリーの設定で、登録の形はこの画面の中だけのものなので、ここで並べる。
function SettingsMcpRoute() {
  return (
    <>
      <McpSettings />
      <McpDelegationGroup
        factory={rootRoute.useLoaderData<typeof router>().factory}
      />
    </>
  );
}

const settingsDevicesRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/settings/devices",
  // 読めなくても投げず、ページを開く。続けて、ページが自分で読み直す。
  loader: async () => ({ phones: await readOnMac(fetchPhones) }),
  component: SettingsPhonesRoute,
});

function SettingsPhonesRoute() {
  const { phones } = settingsDevicesRoute.useLoaderData<typeof router>();
  return <PhoneSettings initial={phones} />;
}

// 離席から戻ったときの「おかえり」の画面。最後に終えた離席の要約を、画面を開くたびと、読み直しのたびに読む。
// 開き直した要約は、タスクの今の状態で出し直されるので、使い回さない。
// 読み直しに失敗したときは、最後に読めた内容を出し続け、知らせはこの画面のルートにだけ付く(`reloadSafe`)。
// 終えた離席がないとき(答えが null)は、覚えた値を捨てる。
const loadLastAway = reloadSafe(
  () => fetchLastAway(),
  () => "",
  (summary) => summary === null,
);

// 終えた離席がなければ、タスクへ移る。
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

// プロダクトのページ。`/` と同じ形で、見出しをプロダクトの名前にし、そのプロダクトのタスクだけを並べる。
// 一覧は、並べ替えの状態を全件で持つので、絞らずに全件を読む(useWorkItemOrder)。プロダクトとは、並べて読む。
// 読み込みはどれも同じルートの知らせを出すので、まとめて1つにする。読めなかった一覧が、読めたプロダクトに隠れないため。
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
const loadRecentProductItems = reloadSafe(
  fetchRecentWorks,
  listQueryKey,
  undefined,
  productStale("recent"),
);
const loadProductMatches = reloadSafe(
  fetchMatches,
  JSON.stringify,
  undefined,
  productStale("matches"),
);

const productRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/products/$id",
  ...LIST_OPTIONS,
  loader: async ({ params, deps: { filter }, ...context }) => {
    const [product, list, recent, leftovers, matches] = await Promise.all([
      loadProduct(params.id, context),
      loadProductWorkItems(undefined, context),
      loadRecentProductItems({ productId: params.id, filter }, context),
      loadLeftoverIssues(context.route.id, productStale("leftovers")),
      loadProductMatches(filter, context),
    ]);
    // ない ID と、消したプロダクトは、存在しないパスと同じ 404 の画面にする。
    if (product === undefined) throw notFound();
    return {
      product,
      items: list.items,
      recent: recent.works,
      leftovers: leftoverIssuesOf(leftovers, product.id),
      matches,
      // 終わったタスクの数。一覧が空のときの文を決めるのに使う。
      doneCount: list.doneCountByProduct[product.id] ?? 0,
    };
  },
  component: ProductRoute,
});

function ProductRoute() {
  const { product } = productRoute.useLoaderData<typeof router>();
  return (
    // ルーターは、同じルートで `params` だけが変わっても、部品を作り直さない。
    // 作り直して、ほかのプロダクトへ移ったときに、行が出入りする動きと、空だったかの判定と、ダイアログの状態を持ち越さないようにする。
    <ProductPage key={product.id} />
  );
}

// 上の階層の画面がないので、「戻る」は置かない。
// 上の帯の右には、追加のボタンの左に、設定の画面へ移る「プロダクトの設定」だけを足す。名前の変更と削除は、設定の画面と ⌘K に置く。
// ⌘K の「このプロダクト」は、この画面にも置く。「名前を変更」は、設定の画面へ移って、名前の欄へフォーカスを移す。
function ProductPage() {
  const { product, items, recent, leftovers, matches, doneCount } =
    productRoute.useLoaderData<typeof router>();
  const { products, factory, savedFilters } =
    rootRoute.useLoaderData<typeof router>();
  const { filter } = productRoute.useLoaderDeps<typeof router>();
  const { saved: savedId } = productRoute.useSearch<typeof router>();
  const navigate = productRoute.useNavigate();
  const actions = useProductActions(product);
  const onPhone = useOnPhone();
  return (
    <>
      <WorkListPage
        title={product.name}
        toolbar={!onPhone && <ProductSettingsLink productId={product.id} />}
        {...(onPhone ? {} : { commands: actions.commands })}
        history={linkOptions({
          to: "/products/$id/history",
          params: { id: product.id },
          search: historySearchOf(filter),
        })}
        items={items}
        recent={recent}
        leftovers={leftovers}
        finishedCount={doneCount}
        products={[]}
        productId={product.id}
        matches={matches}
        filtering={{
          shown: { filter, savedId },
          saved: savedFilters,
          products: onlyProduct(loadedItems(products), product.id),
          onChange: (next) => {
            void navigate({
              ...IN_PLACE_NAVIGATION,
              search: filterSearchOf(next, "open"),
            });
          },
        }}
        fixLimit={factory?.fixLimit}
        factory={sectionFactory(factory)}
      />
      {actions.dialogs}
    </>
  );
}

// プロダクトのページのフィルターで、リポジトリを選べるプロダクト。
function onlyProduct(products: readonly ProductOption[], id: string) {
  return products.filter((product) => product.id === id);
}

const loadProductHistoryWorks = reloadSafe(
  (query: { limit: number; filter: WorkFilter; productId: string }) =>
    fetchFinishedWorks(query),
  (query) =>
    `${query.productId} ${query.limit} ${JSON.stringify(query.filter)}`,
  undefined,
  productStale("history"),
);

const productHistoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/products/$id/history",
  ...HISTORY_OPTIONS,
  loader: async ({ params, deps, ...context }) => {
    const [product, list, page] = await Promise.all([
      loadProduct(params.id, context),
      loadProductWorkItems(undefined, context),
      loadProductHistoryWorks({ ...deps, productId: params.id }, context),
    ]);
    if (product === undefined) throw notFound();
    return {
      ...page,
      openItems: list.items,
      product,
      finishedCount: list.doneCountByProduct[product.id] ?? 0,
    };
  },
  component: ProductHistoryRoute,
});

function ProductHistoryRoute() {
  const { product, works, openItems, hasMore, finishedCount } =
    productHistoryRoute.useLoaderData<typeof router>();
  const { products, factory, savedFilters } =
    rootRoute.useLoaderData<typeof router>();
  const { limit, filter } = productHistoryRoute.useLoaderDeps<typeof router>();
  const { saved: savedId } = productHistoryRoute.useSearch<typeof router>();
  const navigate = productHistoryRoute.useNavigate();
  return (
    <HistoryPage
      // ほかのプロダクトの履歴へ移ったときに、行が出入りする動きと、空だったかの判定を持ち越さないよう、作り直す。
      key={product.id}
      title={productHistoryTitle(product.name)}
      back={{ title: product.name, href: `/products/${product.id}` }}
      works={works}
      openItems={openItems}
      finishedCount={finishedCount}
      fixLimit={factory?.fixLimit}
      products={[]}
      productId={product.id}
      filtering={{
        shown: { filter, savedId },
        saved: savedFilters,
        products: onlyProduct(loadedItems(products), product.id),
        onChange: (next) => {
          void navigate({
            ...IN_PLACE_NAVIGATION,
            search: filterSearchOf(next, "history"),
          });
        },
      }}
      limit={limit}
      hasMore={hasMore}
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
// 点検の行は、リポジトリを外したときに消える流し方を伝えるために、プロダクトと一緒に読む。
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
  const { factory } = rootRoute.useLoaderData<typeof router>();
  if (useOnPhone()) return <MacOnlyPage />;
  // ほかのプロダクトの設定へ移ったときに、入力中の値とダイアログの状態を持ち越さないよう、作り直す。
  return (
    <ProductSettingsPage
      key={product.id}
      product={product}
      factory={factory}
      scheduledChecks={scheduledChecks}
      focusRepository={repository}
    />
  );
}

const routeTree = rootRoute.addChildren([
  workItemsRoute,
  addItemRoute,
  historyRoute,
  ...oldListRoutes,
  oldHistoryRoute,
  workItemRoute.addChildren([
    workItemDescriptionRoute,
    workItemResultRoute,
    workItemRunsRoute,
    workItemLogRoute,
  ]),
  statsRoute.addChildren([
    statsIndexRoute,
    statsDataRoute.addChildren([
      statsOverviewRoute,
      statsQualityRoute,
      statsCostsRoute,
      statsFailuresRoute,
    ]),
  ]),
  menuRoute,
  proposalsRoute,
  proposalRoute,
  scheduledChecksRoute,
  scheduledCheckRoute,
  welcomeBackRoute,
  docsRoute.addChildren([docsIndexRoute, docsPageRoute]),
  settingsListRoute,
  settingsRoute.addChildren([
    settingsGeneralRoute,
    settingsDevicesRoute,
    settingsWorkRoute,
    settingsReviewRoute,
    settingsLimitsRoute,
    settingsGitHubRoute,
    settingsDockerRoute,
    settingsMcpRoute,
  ]),
  productRoute,
  productHistoryRoute,
  ...oldProductListRoutes,
  oldProductHistoryRoute,
  productSettingsRoute,
]);

// 画面の切り替わりより先に、`popstate` を受けさせる。面だけを閉じる「戻る」を、画面の移動と取り違えないため。
startSurfaceHistory();
const screenMoves = createScreenMoves();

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
  // スマホの幅では、画面が切り替わるときに動かす(docs/ui/principles.md の「スマホの画面の切り替わり」)。
  defaultViewTransition: screenMoves.viewTransition,
  // 読み直した中身が前と同じなら、前の値をそのまま使う。値が変わらないので、画面は描き直されない。
  // 切ると、変わらない説明や一覧まで5秒ごとに組み立て直し、その間、スクロールが引っかかる(docs/development/frontend.md)。
  defaultStructuralSharing: true,
});
// どの画面の `router.invalidate()` も、変えた後のデータを読むようにする。
router.invalidate = createFreshInvalidate(router);
screenMoves.watch(router);
// 読み終わるたびに、まだ開いていない「タスク」か「統計」を、前もって読む。デバイスでだけ読む。
router.subscribe("onResolved", () => {
  keptScreens.readAhead();
});
// 離れた画面と、先読みの、読めなかったことは覚えておかない。開いたときに、読み直す間、前のエラーの画面が出るのを防ぐため。
// この知らせは、先読みが終わったときにも出る。
router.subscribe("onResolved", () => {
  router.clearCache({
    filter: ({ loaderData }) => loaderData instanceof LoadFailure,
  });
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
