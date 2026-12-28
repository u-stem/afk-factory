import { describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";

import { z } from "zod";

import { parseNavigateMessage } from "@/client/lib/notification-message";
import { THEME_COLORS } from "@/client/lib/theme";
import { createPwaRoutes } from "@/server/presentation/pwa-routes";

const ORIGIN = "http://127.0.0.1:23500";
const PWA_DIR = new URL("../../client/pwa/", import.meta.url);
const INDEX_HTML = new URL("../../client/index.html", import.meta.url);

const routes = createPwaRoutes(PWA_DIR);
const routeByPath = new Map<string, () => Promise<Response>>(
  Object.entries(routes),
);

const manifestSchema = z.object({
  name: z.string(),
  short_name: z.string(),
  start_url: z.string(),
  scope: z.string(),
  display: z.string(),
  lang: z.string(),
  theme_color: z.string(),
  background_color: z.string(),
  icons: z.array(
    z.object({ src: z.string(), sizes: z.string(), purpose: z.string() }),
  ),
});

// PNG の IHDR にある、幅と高さ。
function pngSize(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return `${view.getUint32(16)}x${view.getUint32(20)}`;
}

describe("the routes of the service worker, the manifest and the icons", () => {
  test.each([
    ["/sw.js", "text/javascript; charset=utf-8"],
    ["/manifest.webmanifest", "application/manifest+json"],
    ["/icon-192.png", "image/png"],
    ["/icon-512.png", "image/png"],
    ["/icon-maskable-512.png", "image/png"],
  ] as const)("serves %s with its content type", async (path, type) => {
    const response = await routes[path]();

    expect(response.headers.get("Content-Type")).toBe(type);
  });

  test.each([
    "/sw.js",
    "/manifest.webmanifest",
    "/icon-192.png",
    "/icon-512.png",
    "/icon-maskable-512.png",
  ] as const)("asks the browser to check %s every time", async (path) => {
    const response = await routes[path]();

    expect(response.headers.get("Cache-Control")).toBe("no-cache");
  });
});

describe("the manifest", () => {
  async function readManifest() {
    const response = await routes["/manifest.webmanifest"]();
    return manifestSchema.parse(await response.json());
  }

  test("names the app", async () => {
    expect(await readManifest()).toMatchObject({
      name: "AFK Factory",
      short_name: "AFK Factory",
      start_url: "/",
      scope: "/",
      display: "standalone",
      lang: "ja",
    });
  });

  test("uses the colors of the light theme", async () => {
    expect(await readManifest()).toMatchObject({
      theme_color: THEME_COLORS.light,
      background_color: THEME_COLORS.light,
    });
  });

  test("declares the size of each icon as the size of its file", async () => {
    const manifest = await readManifest();
    const declared: string[] = [];
    const actual: string[] = [];
    for (const icon of manifest.icons) {
      const response = await routeByPath.get(icon.src)?.();
      declared.push(icon.sizes);
      actual.push(
        pngSize(new Uint8Array((await response?.arrayBuffer()) ?? [])),
      );
    }

    expect(declared).toEqual(actual);
  });

  test("offers a maskable icon", async () => {
    const manifest = await readManifest();

    expect(manifest.icons.map((icon) => icon.purpose)).toContain("maskable");
  });
});

describe("index.html", () => {
  test("adds the manifest before the page renders", async () => {
    const html = await Bun.file(INDEX_HTML).text();

    expect(html).toContain('link.href = "/manifest.webmanifest";');
  });

  // iOS は、ホーム画面に足したアプリのアイコンに、これだけを使う。ないと、題名の1文字目になる。
  test("gives the Home Screen of a phone an icon of its size", async () => {
    const html = await Bun.file(INDEX_HTML).text();
    const href = /rel="apple-touch-icon" href="([^"]+)"/.exec(html)?.[1] ?? "";
    const icon = Bun.file(new URL(href, INDEX_HTML));

    expect(pngSize(new Uint8Array(await icon.arrayBuffer()))).toBe("180x180");
  });

  // 画面の見本の枠が、リンクで外へ移るのを止める(`mockupDocument`)。
  test("lets no frame of the page go anywhere", async () => {
    const html = await Bun.file(INDEX_HTML).text();

    expect(html).toContain(
      `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'" />`,
    );
  });
});

// 配るサービスワーカーを、偽の global で動かす。
type FakeEvent = {
  notification: { data: unknown; close: () => void };
  waitUntil: (promise: Promise<unknown>) => void;
};

async function runServiceWorker(options: {
  windows?: readonly {
    focus: () => Promise<void>;
    postMessage: (m: unknown) => void;
  }[];
}) {
  const calls: string[] = [];
  const listeners = new Map<string, (event: FakeEvent) => void>();
  const self = {
    location: { origin: ORIGIN },
    skipWaiting: async () => {
      calls.push("skipWaiting");
    },
    clients: {
      claim: async () => {
        calls.push("claim");
      },
      matchAll: async () => options.windows ?? [],
      openWindow: async (url: string) => {
        calls.push(`openWindow ${url}`);
      },
    },
    addEventListener: (type: string, listener: (event: FakeEvent) => void) => {
      listeners.set(type, listener);
    },
  };
  const source = await (await routes["/sw.js"]()).text();
  runInNewContext(source, { self, URL });

  const waits: Promise<unknown>[] = [];
  const dispatch = async (type: string, data?: unknown) => {
    const event: FakeEvent = {
      notification: {
        data,
        close: () => {
          calls.push("close");
        },
      },
      waitUntil: (promise) => {
        waits.push(promise);
      },
    };
    listeners.get(type)?.(event);
    await Promise.all(waits);
  };
  return { calls, dispatch, listeners };
}

describe("the service worker", () => {
  test("is plain JavaScript", async () => {
    const source = await (await routes["/sw.js"]()).text();

    expect(source).not.toContain("declare");
  });

  test("listens to the install, activate and notificationclick events", async () => {
    const { listeners } = await runServiceWorker({});

    expect([...listeners.keys()].sort()).toEqual([
      "activate",
      "install",
      "notificationclick",
    ]);
  });

  test("takes over at once when installed", async () => {
    const { calls, dispatch } = await runServiceWorker({});

    await dispatch("install");

    expect(calls).toEqual(["skipWaiting"]);
  });

  test("claims the open pages when activated", async () => {
    const { calls, dispatch } = await runServiceWorker({});

    await dispatch("activate");

    expect(calls).toEqual(["claim"]);
  });

  test("closes the notification that was pressed", async () => {
    const { calls, dispatch } = await runServiceWorker({});

    await dispatch("notificationclick", { url: "/settings" });

    expect(calls[0]).toBe("close");
  });

  test("opens a window at the path when no window is open", async () => {
    const { calls, dispatch } = await runServiceWorker({});

    await dispatch("notificationclick", { url: "/items/item-1/runs" });

    expect(calls).toEqual(["close", "openWindow /items/item-1/runs"]);
  });

  test("brings the open window to the front and tells it where to go", async () => {
    const messages: unknown[] = [];
    const calls: string[] = [];
    const { dispatch } = await runServiceWorker({
      windows: [
        {
          focus: async () => {
            calls.push("focus");
          },
          postMessage: (message) => {
            messages.push(message);
          },
        },
      ],
    });

    await dispatch("notificationclick", { url: "/items/item-1/runs" });

    expect([
      calls,
      messages.map((message) => parseNavigateMessage(message, ORIGIN)),
    ]).toEqual([["focus"], ["/items/item-1/runs"]]);
  });

  test("does not open a window when one is open", async () => {
    const { calls, dispatch } = await runServiceWorker({
      windows: [{ focus: async () => undefined, postMessage: () => undefined }],
    });

    await dispatch("notificationclick", { url: "/settings" });

    expect(calls).toEqual(["close"]);
  });

  test.each([
    ["no data", undefined],
    ["data that is not an object", "x"],
    ["data without a url", {}],
    ["a url that is not a string", { url: 1 }],
  ])("goes to the home for %s", async (_case, data) => {
    const { calls, dispatch } = await runServiceWorker({});

    await dispatch("notificationclick", data);

    expect(calls).toEqual(["close", "openWindow /"]);
  });

  // ページ側の `sameOriginPath`(`notification-message.small.test.ts`)と、同じ入力と同じ答え。
  // 答えが null のものは、ホームへ行く。
  test.each([
    ["a normal path", "/items/item-1/runs", "/items/item-1/runs"],
    ["a path with a query and a hash", "/a?b=1#c", "/a?b=1#c"],
    ["a path without the leading slash", "items", "/items"],
    ["an address of the same site", `${ORIGIN}/settings`, "/settings"],
    ["a protocol-relative address", "//evil.test/", "/"],
    ["a backslash", "/\\evil.test", "/"],
    ["a tab", "/\t/evil.test", "/"],
    ["a newline", "/\n/evil.test", "/"],
    ["an absolute address of another site", "https://evil.test/", "/"],
    ["another port", "http://127.0.0.1:23501/", "/"],
    ["a script address", "javascript:alert(1)", "/"],
    ["an address that cannot be resolved", "http://[", "/"],
  ])(
    "opens the window at the resolved path for %s",
    async (_case, url, path) => {
      const { calls, dispatch } = await runServiceWorker({});

      await dispatch("notificationclick", { url });

      expect(calls).toEqual(["close", `openWindow ${path}`]);
    },
  );
});
