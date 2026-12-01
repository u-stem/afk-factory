import {
  createRootRoute,
  createRoute,
  createRouter,
  notFound,
} from "@tanstack/react-router";
import { AppShell } from "@/client/app/app-shell";
import { ErrorPage, ShellErrorPage } from "@/client/app/error-page";
import { HomePage } from "@/client/app/home-page";
import { NotFoundPage } from "@/client/app/not-found-page";
import { SettingsPage } from "@/client/features/settings/components/settings-page";
import { fetchWorkItem } from "@/client/features/work-items/api/work-items-api";
import { WorkItemDetailPage } from "@/client/features/work-items/components/work-item-detail-page";

// 画面は遅延読み込みにしない。読み込み待ちの空白が、移動のたびのちらつきになるため。
const rootRoute = createRootRoute({
  component: AppShell,
  notFoundComponent: NotFoundPage,
  // 枠そのものの例外では、枠の外に出すので、画面全体の中央に置く版を使う。
  errorComponent: ShellErrorPage,
});

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: HomePage,
});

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
  component: SettingsPage,
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  workItemRoute,
  settingsRoute,
]);

/** 管理画面のルーター。サーバーは API 以外のどのパスにも SPA の HTML を返す。 */
export const router = createRouter({
  routeTree,
  defaultErrorComponent: ErrorPage,
  // 読み直しが終わるまで、前の画面を出したまま待つ。
  // 古い一覧が先に出て、後から行が増えるちらつきを防ぐため。
  defaultStaleReloadMode: "blocking",
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
