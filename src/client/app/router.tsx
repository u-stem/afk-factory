import {
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { AppShell } from "@/client/app/app-shell";
import { HomePage } from "@/client/app/home-page";
import { NotFoundPage } from "@/client/app/not-found-page";

// 画面は遅延読み込みにしない。読み込み待ちの空白が、移動のたびのちらつきになるため。
const rootRoute = createRootRoute({
  component: AppShell,
  notFoundComponent: NotFoundPage,
});

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: HomePage,
});

const routeTree = rootRoute.addChildren([homeRoute]);

/** 管理画面のルーター。サーバーは API 以外のどのパスにも SPA の HTML を返す。 */
export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
