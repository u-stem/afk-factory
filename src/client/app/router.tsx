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
} from "@/client/features/products/api/products-api";
import { ProductSettingsPage } from "@/client/features/products/components/product-settings-page";
import { createProductListLoader } from "@/client/features/products/lib/product-list";
import { fetchGithubOwners } from "@/client/features/settings/api/github-owners-api";
import { SettingsPage } from "@/client/features/settings/components/settings-page";
import {
  fetchWorkItem,
  fetchWorkItems,
} from "@/client/features/work-items/api/work-items-api";
import { WorkItemDetailPage } from "@/client/features/work-items/components/work-item-detail-page";
import { WorkItemsPage } from "@/client/features/work-items/components/work-items-page";

// サイドバーと ⌘K に並べる、生きているプロダクトの一覧を読む。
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
  return <WorkItemsPage items={workItemsRoute.useLoaderData()} />;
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
  return <WorkItemDetailPage item={workItemRoute.useLoaderData()} />;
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

const productSettingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/products/$id/settings",
  loader: async ({ params }) => {
    const product = await fetchProduct(params.id);
    // ない ID と、消したプロダクトは、存在しないパスと同じ 404 の画面にする。
    if (product === undefined) throw notFound();
    return product;
  },
  component: ProductSettingsRoute,
});

function ProductSettingsRoute() {
  return <ProductSettingsPage product={productSettingsRoute.useLoaderData()} />;
}

const routeTree = rootRoute.addChildren([
  workItemsRoute,
  workItemRoute,
  settingsRoute,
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
