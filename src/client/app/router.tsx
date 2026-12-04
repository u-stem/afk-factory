import {
  createRootRoute,
  createRoute,
  createRouter,
  linkOptions,
  notFound,
  Outlet,
  useMatch,
} from "@tanstack/react-router";

import { AppShell } from "@/client/app/app-shell";
import { ErrorPage, ShellErrorPage } from "@/client/app/error-page";
import { NotFoundPage } from "@/client/app/not-found-page";
import { Page } from "@/client/components/page";
import { PageTabs } from "@/client/components/page-tabs";
import { fetchFactory } from "@/client/features/factory/api/factory-api";
import { AgentSettingsSection } from "@/client/features/factory/components/agent-settings-section";
import {
  fetchProduct,
  fetchProducts,
  type ProductDetail,
} from "@/client/features/products/api/products-api";
import { ProductSettingsTab } from "@/client/features/products/components/product-settings-tab";
import { useProductActions } from "@/client/features/products/hooks/use-product-actions";
import {
  loadedItems,
  toProductList,
} from "@/client/features/products/lib/product-list";
import { fetchGithubOwners } from "@/client/features/settings/api/github-owners-api";
import { SettingsPage } from "@/client/features/settings/components/settings-page";
import {
  fetchFinishedWorkItems,
  fetchRuns,
  fetchWorkItem,
  fetchWorkItems,
} from "@/client/features/work-items/api/work-items-api";
import { AddWorkItemButton } from "@/client/features/work-items/components/add-work-item-button";
import { WorkItemDetailPage } from "@/client/features/work-items/components/work-item-detail-page";
import {
  DoneWorkItems,
  ProductWorkItemsTab,
  UnfinishedWorkItems,
  WorkItemsPage,
} from "@/client/features/work-items/components/work-items-page";
import {
  DONE_PAGE_SIZE,
  parseDoneLimit,
  unfinishedCountOf,
} from "@/client/features/work-items/lib/work-item-views";
import { createLastGoodLoader } from "@/client/lib/last-good-loader";

// ルートの部品の中では、loader のデータを読むフックに `<typeof router>` を必ず渡す。
// 省くと、登録したルーターの型が、このファイルの部品自身を通して循環し、any に崩れて、型の食い違いを見逃すため。

// ルートの loader が読む、生きているプロダクトの一覧とファクトリーの状態。
// どちらも読めなくても投げず、最後に読めた値を返す(一度も読めていなければ、一覧は `failed`、ファクトリーは null)。
const loadProducts = createLastGoodLoader(fetchProducts);
const loadFactory = createLastGoodLoader(fetchFactory);

// 画面は遅延読み込みにしない(docs/ui/principles.md の「ちらつかせない」)。
const rootRoute = createRootRoute({
  // 画面のデータを変えたら、`router.invalidate()` でこの2つも読み直す(docs/ui/principles.md の「画面のデータ」)。
  loader: async () => {
    const [products, factory] = await Promise.all([
      loadProducts(),
      loadFactory(),
    ]);
    return { products: toProductList(products), factory };
  },
  component: AppShell,
  notFoundComponent: NotFoundPage,
  // 枠そのものの例外では、枠の外に出すので、画面全体の中央に置く版を使う。
  errorComponent: ShellErrorPage,
});

// 作業項目の一覧の画面の枠。見出し、追加のボタン、未完了と完了の切り替えを持ち、表示の本文を `Outlet` に描く。
// 2つの表示(未完了の `/` と完了の `/done`)を子のルートにして、表示を移っても枠を作り直さない。
// パスを持たない枠なので、「戻る」の画面の見分け(`screenKey`)では、2つの表示が同じ画面になる。
// 未完了の一覧は、完了の表示でも読む。切り替えに未完了の数を添えるため。
const workItemsRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "work-items",
  loader: () => fetchWorkItems(),
  component: WorkItemsRoute,
});

function WorkItemsRoute() {
  const list = workItemsRoute.useLoaderData<typeof router>();
  // 描いている表示。位置ではなく描いているマッチで決める(プロダクトのページのタブと同じ)。
  const onDone =
    useMatch({ from: doneItemsRoute.id, shouldThrow: false }) !== undefined;
  return (
    <WorkItemsPage
      view={onDone ? "done" : "unfinished"}
      counts={{
        unfinished: unfinishedCountOf(list.items, undefined),
        done: list.doneCount,
      }}
    >
      <Outlet />
    </WorkItemsPage>
  );
}

const unfinishedItemsRoute = createRoute({
  getParentRoute: () => workItemsRoute,
  path: "/",
  component: UnfinishedItemsRoute,
});

function UnfinishedItemsRoute() {
  const { products, factory } = rootRoute.useLoaderData<typeof router>();
  const list = workItemsRoute.useLoaderData<typeof router>();
  return (
    <UnfinishedWorkItems
      items={list.items}
      products={loadedItems(products)}
      productId={undefined}
      doneCount={list.doneCount}
      fixLimit={factory?.fixLimit}
    />
  );
}

// 完了の表示の、URL の問い合わせ。`limit` は「さらに表示」で増やした件数で、省くと最初の件数で読む。
// 件数を URL に置き、読み込み直しと「戻る」と 5 秒ごとの読み直しで、同じ件数を読む。
// 読めない値でも、キーを undefined で返す。キーを省くと、ルーターが URL の元の値を残し、そのまま API に送ってしまうため。
function validateDoneSearch(search: Record<string, unknown>): {
  limit?: number | undefined;
} {
  return { limit: parseDoneLimit(search["limit"]) };
}

const doneItemsRoute = createRoute({
  getParentRoute: () => workItemsRoute,
  path: "done",
  validateSearch: validateDoneSearch,
  loaderDeps: ({ search }) => ({ limit: search.limit ?? DONE_PAGE_SIZE }),
  loader: ({ deps }) =>
    fetchFinishedWorkItems({ limit: deps.limit, productId: undefined }),
  component: DoneItemsRoute,
});

function DoneItemsRoute() {
  const page = doneItemsRoute.useLoaderData<typeof router>();
  const { limit } = doneItemsRoute.useLoaderDeps<typeof router>();
  const navigate = doneItemsRoute.useNavigate();
  return (
    <DoneWorkItems
      items={page.items}
      products={loadedItems(rootRoute.useLoaderData<typeof router>().products)}
      inProduct={false}
      limit={limit}
      hasMore={page.hasMore}
      // 件数を増やしても履歴は足さず、スクロールの位置も保つ。
      onShowMore={(next) => {
        void navigate({
          search: { limit: next },
          replace: true,
          resetScroll: false,
        });
      }}
    />
  );
}

// 作業項目の詳細の枠。見出し、タブ、属性の欄、上の帯の操作を持ち、2つのタブ(説明と実行)の本文も描く。
// 2つのタブを子のルートにして、タブを移っても枠を作り直さない(docs/ui/detail.md の「詳細の実行の情報」)。
// 子のルートは、どのタブかを URL で表すだけで、読むものも描くものも持たない。どちらのタブも、この枠が読んだ項目と実行を使うため。
const workItemRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/items/$id",
  // 項目と実行は、並べて読む。
  loader: async ({ params }) => {
    const [item, runs] = await Promise.all([
      fetchWorkItem(params.id),
      fetchRuns(params.id),
    ]);
    // ない ID は、存在しないパスと同じ 404 の画面にする。
    // 片方を読む間に消されたときも、同じにする。
    if (item === undefined || runs === undefined) throw notFound();
    return { item, runs };
  },
  component: WorkItemRoute,
});

function WorkItemRoute() {
  const { item, runs } = workItemRoute.useLoaderData<typeof router>();
  const { products, factory } = rootRoute.useLoaderData<typeof router>();
  // 描いているタブ。位置ではなく描いているマッチで決める(プロダクトのページと同じ)。
  const onRuns =
    useMatch({ from: workItemRunsRoute.id, shouldThrow: false }) !== undefined;
  // 機能どうしは import しないので、ファクトリーの状態から実行の上限だけを取り出して渡す。
  return (
    <WorkItemDetailPage
      tab={onRuns ? "runs" : "description"}
      item={item}
      runs={runs}
      products={loadedItems(products)}
      limits={
        factory === null
          ? undefined
          : {
              fixLimit: factory.fixLimit,
              timeLimitMinutes: factory.settings.timeLimitMinutes,
              budgetUsd: factory.settings.budgetUsd,
            }
      }
    />
  );
}

const workItemDescriptionRoute = createRoute({
  getParentRoute: () => workItemRoute,
  path: "/",
});

const workItemRunsRoute = createRoute({
  getParentRoute: () => workItemRoute,
  path: "runs",
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  loader: () => fetchGithubOwners(),
  component: SettingsRoute,
});

function SettingsRoute() {
  // 機能どうしは import しないので、エージェントの節は app が作って設定の画面へ渡す。
  return (
    <SettingsPage
      githubOwners={settingsRoute.useLoaderData<typeof router>()}
      agentSection={
        <AgentSettingsSection
          factory={rootRoute.useLoaderData<typeof router>().factory}
        />
      }
    />
  );
}

// プロダクトのページの枠。見出し、タブ、上の帯の操作、⌘K のコマンド、ダイアログを持ち、タブの本文を `Outlet` に描く。
// 2つのタブを子のルートにして、タブを移っても枠を作り直さない(docs/ui/products.md の「場所とタブ」)。
// 作り直した要素には、止まったポインターのホバーが、次にポインターが動くまで当たらない。
const productRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/products/$id",
  loader: async ({ params }) => {
    const product = await fetchProduct(params.id);
    // ない ID と、消したプロダクトは、存在しないパスと同じ 404 の画面にする。
    if (product === undefined) throw notFound();
    return product;
  },
  component: ProductRoute,
});

function ProductRoute() {
  const product = productRoute.useLoaderData<typeof router>();
  return (
    // ルーターは、同じルートで `params` だけが変わっても、部品を作り直さない。
    // 作り直して、ほかのプロダクトへ移ったときに、行が出入りする動きと、空だったかの判定と、入力中の値と、ダイアログの状態を持ち越さないようにする。
    <ProductPage key={product.id} product={product} />
  );
}

// 上の階層の画面がないので、「戻る」は置かない(スマホの幅では、帯の左に「サイドバーを開く」が出る)。
function ProductPage({ product }: { product: ProductDetail }) {
  const actions = useProductActions(product);
  // 描いているタブ。移る先の読み込みを待つ間は、前のタブの本文が出ているので、位置ではなく描いているマッチで決める。
  const onSettings =
    useMatch({ from: productSettingsRoute.id, shouldThrow: false }) !==
    undefined;
  return (
    <>
      <Page
        title={product.name}
        toolbar={actions.toolbar}
        commands={actions.commands}
        tabs={
          <PageTabs
            label="プロダクト"
            tabs={[
              {
                label: "作業項目",
                link: linkOptions({
                  to: "/products/$id",
                  params: { id: product.id },
                }),
              },
              {
                label: "設定",
                link: linkOptions({
                  to: "/products/$id/settings",
                  params: { id: product.id },
                }),
              },
            ]}
            current={onSettings ? 1 : 0}
          />
        }
        actions={onSettings ? undefined : <AddWorkItemButton />}
      >
        <Outlet />
      </Page>
      {actions.dialogs}
    </>
  );
}

// 作業項目のタブの枠。未完了と完了の切り替えを持ち、表示の本文を `Outlet` に描く。
// 全体の一覧と同じく、2つの表示を子のルートにして、表示を移っても枠を作り直さない。
// 並べ替えの状態は全件で持つので、未完了の一覧は絞らずに全件を読む(useWorkItemOrder)。
const productItemsRoute = createRoute({
  getParentRoute: () => productRoute,
  id: "items",
  loader: () => fetchWorkItems(),
  component: ProductItemsRoute,
  // 例外は、タブの本文の中ではなく、プロダクトのページ全体に出す(枠の境界まで投げる)。
  errorComponent: false,
});

function ProductItemsRoute() {
  const list = productItemsRoute.useLoaderData<typeof router>();
  const productId = productRoute.useLoaderData<typeof router>().id;
  const onDone =
    useMatch({ from: productDoneItemsRoute.id, shouldThrow: false }) !==
    undefined;
  return (
    <ProductWorkItemsTab
      productId={productId}
      view={onDone ? "done" : "unfinished"}
      counts={{
        unfinished: unfinishedCountOf(list.items, productId),
        done: list.doneCountByProduct[productId] ?? 0,
      }}
    >
      <Outlet />
    </ProductWorkItemsTab>
  );
}

const productUnfinishedItemsRoute = createRoute({
  getParentRoute: () => productItemsRoute,
  path: "/",
  component: ProductUnfinishedItemsRoute,
  // 親と同じく、例外はプロダクトのページ全体に出す。
  errorComponent: false,
});

function ProductUnfinishedItemsRoute() {
  const list = productItemsRoute.useLoaderData<typeof router>();
  const productId = productRoute.useLoaderData<typeof router>().id;
  // 機能どうしは import しないので、ファクトリーの状態から直しの上限だけを取り出して渡す。
  return (
    <UnfinishedWorkItems
      items={list.items}
      products={[]}
      productId={productId}
      doneCount={list.doneCountByProduct[productId] ?? 0}
      fixLimit={rootRoute.useLoaderData<typeof router>().factory?.fixLimit}
    />
  );
}

const productDoneItemsRoute = createRoute({
  getParentRoute: () => productItemsRoute,
  path: "done",
  validateSearch: validateDoneSearch,
  loaderDeps: ({ search }) => ({ limit: search.limit ?? DONE_PAGE_SIZE }),
  loader: ({ params, deps }) =>
    fetchFinishedWorkItems({ limit: deps.limit, productId: params.id }),
  component: ProductDoneItemsRoute,
  // 親と同じく、例外はプロダクトのページ全体に出す。
  errorComponent: false,
});

function ProductDoneItemsRoute() {
  const page = productDoneItemsRoute.useLoaderData<typeof router>();
  const { limit } = productDoneItemsRoute.useLoaderDeps<typeof router>();
  const navigate = productDoneItemsRoute.useNavigate();
  return (
    <DoneWorkItems
      items={page.items}
      products={[]}
      inProduct
      limit={limit}
      hasMore={page.hasMore}
      onShowMore={(next) => {
        void navigate({
          search: { limit: next },
          replace: true,
          resetScroll: false,
        });
      }}
    />
  );
}

const productSettingsRoute = createRoute({
  getParentRoute: () => productRoute,
  path: "settings",
  // リポジトリの欄の例の文と、名前だけの入力の案内に、GitHub の owner を使う。
  // 機能どうしは import しないので、app が読んでプロダクトの機能へ渡す。
  // owner は案内に使うだけなので、読めなくても画面は出す(owner がないときの文になる)。
  loader: () =>
    fetchGithubOwners().then(
      (owners) => owners.items.map((owner) => owner.name),
      () => [],
    ),
  component: ProductSettingsRoute,
  // 例外は、タブの本文の中ではなく、プロダクトのページ全体に出す(枠の境界まで投げる)。
  errorComponent: false,
});

function ProductSettingsRoute() {
  return (
    <ProductSettingsTab
      product={productRoute.useLoaderData<typeof router>()}
      githubOwners={productSettingsRoute.useLoaderData<typeof router>()}
    />
  );
}

const routeTree = rootRoute.addChildren([
  workItemsRoute.addChildren([unfinishedItemsRoute, doneItemsRoute]),
  workItemRoute.addChildren([workItemDescriptionRoute, workItemRunsRoute]),
  settingsRoute,
  productRoute.addChildren([
    productItemsRoute.addChildren([
      productUnfinishedItemsRoute,
      productDoneItemsRoute,
    ]),
    productSettingsRoute,
  ]),
]);

/** 管理画面のルーター。サーバーは API 以外のどのパスにも SPA の HTML を返す。 */
export const router = createRouter({
  routeTree,
  defaultErrorComponent: ErrorPage,
  // 読み直しが終わるまで、前の画面を出したまま待つ(docs/ui/principles.md の「ちらつかせない」)。
  defaultStaleReloadMode: "blocking",
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
