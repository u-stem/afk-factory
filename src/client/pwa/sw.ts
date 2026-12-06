/**
 * 通知を押したときに、アプリを開くための、最小のサービスワーカー。
 *
 * やることは、通知を押したら、開いているアプリのウィンドウへ移動先を知らせて前に出すか、なければウィンドウを開くことだけ。
 * `fetch` も、キャッシュも、プッシュも扱わない。
 * `server/presentation/pwa-routes.ts` が、型を外して `/sw.js` で配る。ほかのファイルを import しない(1つのファイルとして動くため)。
 */

// サービスワーカーの global は DOM の型にない。使うものだけ、型を書く。
type WindowClient = {
  focus(): Promise<unknown>;
  postMessage(message: unknown): void;
};

type ClickEvent = {
  readonly notification: { readonly data: unknown; close(): void };
  waitUntil(promise: Promise<unknown>): void;
};

type LifecycleEvent = { waitUntil(promise: Promise<unknown>): void };

declare const self: {
  skipWaiting(): Promise<void>;
  readonly clients: {
    claim(): Promise<void>;
    matchAll(options: {
      type: "window";
      includeUncontrolled: boolean;
    }): Promise<readonly WindowClient[]>;
    openWindow(url: string): Promise<unknown>;
  };
  addEventListener(
    type: "install",
    listener: (event: LifecycleEvent) => void,
  ): void;
  addEventListener(
    type: "activate",
    listener: (event: LifecycleEvent) => void,
  ): void;
  addEventListener(
    type: "notificationclick",
    listener: (event: ClickEvent) => void,
  ): void;
};

// 通知の `data.url`。このアプリの中のパスだけを受ける。それ以外は、ホームにする。
function destinationOf(data: unknown): string {
  if (typeof data !== "object" || data === null || !("url" in data)) return "/";
  const url = data.url;
  return typeof url === "string" && /^\/(?!\/)/.test(url) ? url : "/";
}

async function openApp(path: string): Promise<void> {
  // 一番最近フォーカスしたウィンドウが先頭に来る。
  const [target] = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  if (target === undefined) {
    await self.clients.openWindow(path);
    return;
  }
  await target.focus();
  // 移るのは、ページのルーターに任せる。ページを読み込み直さず、開いている画面の状態を保つため。
  target.postMessage({ type: "navigate", url: path });
}

// 更新を、待たずにすぐ効かせる。
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openApp(destinationOf(event.notification.data)));
});
