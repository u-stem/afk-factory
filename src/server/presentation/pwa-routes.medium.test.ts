import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { runInNewContext } from "node:vm";

import { z } from "zod";

import { ACCENT_IDS } from "@/client/lib/accent";
import { ACCENT_LINKS, inAccent } from "@/client/lib/accent-icons";
import { parseNavigateMessage } from "@/client/lib/notification-message";
import { THEME_COLORS } from "@/client/lib/theme";
import { createPwaRoutes } from "@/server/presentation/pwa-routes";

const ORIGIN = "http://127.0.0.1:23500";
const PWA_DIR = new URL("../../client/pwa/", import.meta.url);
const INDEX_HTML = new URL("../../client/index.html", import.meta.url);

const routes = createPwaRoutes(PWA_DIR);
type Path = keyof typeof routes;
const isPath = (path: string): path is Path => Object.hasOwn(routes, path);

// 画面が指す URL(パスと問い合わせ)で、ルートを呼ぶ。
async function get(url: string): Promise<Response> {
  const { pathname } = new URL(url, ORIGIN);
  if (!isPath(pathname)) throw new Error(`No route: ${pathname}`);
  return routes[pathname](new Request(new URL(url, ORIGIN)));
}

const bytesOf = async (body: Blob | Response) =>
  Buffer.from(await body.arrayBuffer()).toString("base64");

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
    ["/apple-touch-icon.png", "image/png"],
    ["/icon-192.png", "image/png"],
    ["/icon-512.png", "image/png"],
    ["/icon-maskable-512.png", "image/png"],
  ] as const)("serves %s with its content type", async (path, type) => {
    const response = await get(path);

    expect(response.headers.get("Content-Type")).toBe(type);
  });

  test.each([
    "/sw.js",
    "/manifest.webmanifest",
    "/apple-touch-icon.png",
    "/icon-192.png",
    "/icon-512.png",
    "/icon-maskable-512.png",
  ] as const)("asks the browser to check %s every time", async (path) => {
    const response = await get(path);

    expect(response.headers.get("Cache-Control")).toBe("no-cache");
  });
});

describe("the images in the accent", () => {
  test("exist for every accent", () => {
    const folders = readdirSync(new URL("icons/", PWA_DIR), {
      withFileTypes: true,
    }).filter((entry) => entry.isDirectory());

    expect(folders.map(({ name }) => name).sort()).toEqual(
      [...ACCENT_IDS].sort(),
    );
  });

  test("are the ones of the asked accent", async () => {
    const pink = Bun.file(new URL("icons/pink/icon-192.png", PWA_DIR));

    expect(await bytesOf(await get("/icon-192.png?accent=pink"))).toBe(
      await bytesOf(pink),
    );
  });

  test.each(["", "?accent=", "?accent=black", "?accent=../blue", "?accent=."])(
    "are the default ones for %p",
    async (query) => {
      const blue = Bun.file(new URL("icons/blue/icon-192.png", PWA_DIR));

      expect(await bytesOf(await get(`/icon-192.png${query}`))).toBe(
        await bytesOf(blue),
      );
    },
  );
});

describe("the manifest", () => {
  async function readManifest(query = "") {
    const response = await get(`/manifest.webmanifest${query}`);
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
      const response = await get(icon.src);
      declared.push(icon.sizes);
      actual.push(pngSize(new Uint8Array(await response.arrayBuffer())));
    }

    expect(declared).toEqual(actual);
  });

  test("points to the icons of the accent it was asked in", async () => {
    const { icons } = await readManifest("?accent=pink");

    expect(icons.map(({ src }) => src)).toEqual([
      "/icon-192.png?accent=pink",
      "/icon-512.png?accent=pink",
      "/icon-maskable-512.png?accent=pink",
    ]);
  });

  test("offers a maskable icon", async () => {
    const manifest = await readManifest();

    expect(manifest.icons.map((icon) => icon.purpose)).toContain("maskable");
  });
});

describe("index.html", () => {
  // 色を替えたときに指し直す側(`use-accent-icons.ts`)と、同じリンクを足す。
  test("adds the links that follow the accent, before the page renders", async () => {
    const html = await Bun.file(INDEX_HTML).text();
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
      .map(([, body = ""]) => body)
      .find((body) => body.includes('createElement("link")'));
    const added: Record<string, string> = {};
    runInNewContext(script ?? "", {
      document: {
        documentElement: { dataset: { accent: "pink" } },
        createElement: () => ({ rel: "", href: "" }),
        head: {
          append: (link: { rel: string; href: string }) => {
            added[link.rel] = link.href;
          },
        },
      },
    });

    expect(added).toEqual(
      Object.fromEntries(
        ACCENT_LINKS.map(({ rel, path }) => [rel, inAccent(path, "pink")]),
      ),
    );
  });

  // iOS は、ホーム画面のアイコンに、これだけを使う。ないと、題名の1文字目になる。
  test("gives the Home Screen of a phone an icon of its size", async () => {
    const response = await get("/apple-touch-icon.png?accent=pink");

    expect(pngSize(new Uint8Array(await response.arrayBuffer()))).toBe(
      "180x180",
    );
  });

  // 画面のモックアップの枠が、リンクで外へ移るのを止める(`mockupDocument`)。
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
  data?: { json: () => unknown };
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
    registration: {
      showNotification: async (title: string, shown: unknown) => {
        calls.push(`show ${title} ${JSON.stringify(shown)}`);
      },
    },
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
  const source = await (await get("/sw.js")).text();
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
      data: {
        json: () => (typeof data === "string" ? JSON.parse(data) : data),
      },
    };
    listeners.get(type)?.(event);
    await Promise.all(waits);
  };
  return { calls, dispatch, listeners };
}

describe("the service worker", () => {
  test("is plain JavaScript", async () => {
    const source = await (await get("/sw.js")).text();

    expect(source).not.toContain("declare");
  });

  test("listens to the install, activate, push and notificationclick events", async () => {
    const { listeners } = await runServiceWorker({});

    expect([...listeners.keys()].sort()).toEqual([
      "activate",
      "install",
      "notificationclick",
      "push",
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

  // 送る形は、`apple-push-sender.medium.test.ts` が確かめるものと同じである。
  test("shows what the Mac sent through Apple", async () => {
    const { calls, dispatch } = await runServiceWorker({});

    await dispatch("push", {
      web_push: 8030,
      notification: {
        title: "作業が止まりました",
        body: "ログイン画面を直す",
        navigate: `${ORIGIN}/items/1/runs`,
        tag: "input:1",
        lang: "ja",
      },
    });

    expect(calls).toEqual([
      `show 作業が止まりました ${JSON.stringify({
        body: "ログイン画面を直す",
        tag: "input:1",
        icon: "/icon-192.png",
        lang: "ja",
        data: { url: `${ORIGIN}/items/1/runs` },
      })}`,
    ]);
  });

  // 何も出さないと、ブラウザが、通知の受け取りを取り消す。
  test.each([
    ["no message", undefined],
    ["a message that is not JSON", "{"],
    ["a message without a notification", {}],
    ["a notification without a title", { notification: {} }],
  ])("shows something even for %s", async (_case, data) => {
    const { calls, dispatch } = await runServiceWorker({});

    await dispatch("push", data);

    expect(calls).toEqual([
      expect.stringMatching(/^show 新しい知らせがあります /),
    ]);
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
