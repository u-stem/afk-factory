import {
  createRootRoute,
  createRoute,
  createRouter,
  notFound,
} from "@tanstack/react-router";

import { AppShell } from "@/client/app/app-shell";
import { ErrorPage, ShellErrorPage } from "@/client/app/error-page";
import { NotFoundPage } from "@/client/app/not-found-page";
import {
  fetchProduct,
  fetchProducts,
  type ProductDetail,
} from "@/client/features/products/api/products-api";
import { ProductSettingsPage } from "@/client/features/products/components/product-settings-page";
import { useProductActions } from "@/client/features/products/hooks/use-product-actions";
import {
  createProductListLoader,
  loadedItems,
} from "@/client/features/products/lib/product-list";
import { fetchGithubOwners } from "@/client/features/settings/api/github-owners-api";
import { SettingsPage } from "@/client/features/settings/components/settings-page";
import {
  fetchWorkItem,
  fetchWorkItems,
  type WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import { WorkItemDetailPage } from "@/client/features/work-items/components/work-item-detail-page";
import { WorkItemsPage } from "@/client/features/work-items/components/work-items-page";

// ルートの loader が読む、生きているプロダクトの一覧。
// 読めなくても投げず、最後に読めた一覧を返す(一度も読めていなければ `failed`)。
const loadProducts = createProductListLoader(fetchProducts);

// 画面は遅延読み込みにしない(docs/ui.md の「ちらつかせない」)。
const rootRoute = createRootRoute({
  // 画面のデータを変えたら、`router.invalidate()` でこの一覧も読み直す(docs/ui.md の「画面のデータ」)。
  loader: () => loadProducts(),
  component: AppShell,
  notFoundComponent: NotFoundPage,
  // 枠そのものの例外では、枠の外に出すので、画面全体の中央に置く版を使う。
  errorComponent: ShellErrorPage,
});

const workItemsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  loader: () => fetchWorkItems(),
  component: WorkItemsRoute,
});

function WorkItemsRoute() {
  return (
    <WorkItemsPage
      items={workItemsRoute.useLoaderData()}
      products={loadedItems(rootRoute.useLoaderData())}
    />
  );
}

const workItemRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/items/$id",
  loader: async ({ params }) => {
    const item = await fetchWorkItem(params.id);
    // ない ID は、存在しないパスと同じ 404 の画面にする。
    if (item === undefined) throw notFound();
    return item;
  },
  component: WorkItemRoute,
});

function WorkItemRoute() {
  return (
    <WorkItemDetailPage
      item={workItemRoute.useLoaderData()}
      products={loadedItems(rootRoute.useLoaderData())}
    />
  );
}

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  loader: () => fetchGithubOwners(),
  component: SettingsRoute,
});

function SettingsRoute() {
  return <SettingsPage githubOwners={settingsRoute.useLoaderData()} />;
}

const productRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/products/$id",
  loader: async ({ params }) => {
    // 並べ替えの状態は全件で持つので、作業項目は絞らずに全件を読む(useWorkItemOrder)。
    const [product, items] = await Promise.all([
      fetchProduct(params.id),
      fetchWorkItems(),
    ]);
    // ない ID と、消したプロダクトは、存在しないパスと同じ 404 の画面にする。
    if (product === undefined) throw notFound();
    return { product, items };
  },
  component: ProductRoute,
});

function ProductRoute() {
  const { product, items } = productRoute.useLoaderData();
  return (
    // ルーターは、同じルートで `params` だけが変わっても、部品を作り直さない。
    // 作り直して、ほかのプロダクトへ移ったときに、行が出入りする動きと、空だったかの判定と、ダイアログの状態を持ち越さないようにする。
    <ProductItemsScreen key={product.id} product={product} items={items} />
  );
}

function ProductItemsScreen({
  product,
  items,
}: {
  product: ProductDetail;
  items: readonly WorkItemSummary[];
}) {
  const actions = useProductActions(product);
  return (
    <>
      <WorkItemsPage
        items={items}
        products={loadedItems(rootRoute.useLoaderData())}
        product={{ id: product.id, name: product.name }}
        toolbar={actions.toolbar}
        commands={actions.commands}
      />
      {actions.dialogs}
    </>
  );
}

const productSettingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/products/$id/settings",
  loader: async ({ params }) => {
    // リポジトリの欄の例の文と、名前だけの入力の案内に、GitHub の owner を使う。
    // 機能どうしは import しないので、app が読んでプロダクトの機能へ渡す。
    // owner は案内に使うだけなので、読めなくても画面は出す(owner がないときの文になる)。
    const [product, githubOwnerNames] = await Promise.all([
      fetchProduct(params.id),
      fetchGithubOwners().then(
        (owners) => owners.items.map((owner) => owner.name),
        () => [],
      ),
    ]);
    // ない ID と、消したプロダクトは、存在しないパスと同じ 404 の画面にする。
    if (product === undefined) throw notFound();
    return { product, githubOwnerNames };
  },
  component: ProductSettingsRoute,
});

function ProductSettingsRoute() {
  const { product, githubOwnerNames } = productSettingsRoute.useLoaderData();
  return (
    <ProductSettingsPage product={product} githubOwners={githubOwnerNames} />
  );
}

const routeTree = rootRoute.addChildren([
  workItemsRoute,
  workItemRoute,
  settingsRoute,
  productRoute,
  productSettingsRoute,
]);

/** 管理画面のルーター。サーバーは API 以外のどのパスにも SPA の HTML を返す。 */
export const router = createRouter({
  routeTree,
  defaultErrorComponent: ErrorPage,
  // 読み直しが終わるまで、前の画面を出したまま待つ(docs/ui.md の「ちらつかせない」)。
  defaultStaleReloadMode: "blocking",
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
