/**
 * 中身の変わらない読み直しでも、読み直せたことを知って動くものを確かめる。
 *
 * 中身が同じ間は、画面を描き直さず、データの参照も替わらない。参照が替わることを当てにしたコードは、ここで落ちる。
 * サーバーの答えは、ブラウザの側で書き換える。共有のサーバーの状態は変えない。
 * 決まりの SSOT は docs/development/frontend.md の「画面のデータ」にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Page, Route } from "@playwright/test";

import type { Factory } from "@/shared/api-types";

declare global {
  interface Window {
    /** 通知を出す頼みの記録。`refuses` の間は断る。 */
    notifications: { refuses: boolean; refused: string[]; shown: string[] };
  }
}

// 読み直しの間隔(5秒)の、2回分の余裕。
const NEXT_RELOAD_MS = 15_000;

const VERSION = "v99.0.0";
const LONG_AGO = "2026-01-01T00:00:00.000Z";

/** ファクトリーの状態の答えの一部を、いつも同じ値に替える。`fails` が true の間は、つながらなかったことにする。 */
async function answerFactory(
  page: Page,
  options: {
    readonly parts: (body: Factory) => object;
    readonly fails?: () => boolean;
  },
) {
  await page.route(
    (url) => url.pathname === "/api/factory",
    async (route) => {
      if (options.fails?.() === true) {
        await route.abort();
        return;
      }
      const response = await route.fetch();
      const body: Factory = await response.json();
      await route.fulfill({
        response,
        json: { ...body, ...options.parts(body) },
      });
    },
  );
}

test.describe("after a reload that did not reach the server", () => {
  test.use({
    allowedErrors: {
      patterns: [{ text: /net::ERR_FAILED/, url: /\/api\/factory$/ }],
    },
  });

  test("the update button returns when the server answers the same state as before the press", async ({
    page,
  }) => {
    let down = false;
    await answerFactory(page, {
      parts: () => ({
        update: { kind: "available", tag: VERSION, blocker: null },
      }),
      fails: () => down,
    });
    await page.route(
      (url) => url.pathname === "/api/factory/update",
      async (route) => {
        // 受けた直後に、サーバーが止まる。
        down = true;
        await route.fulfill({ json: { kind: "waiting", tag: VERSION } });
      },
    );
    await page.goto("/settings");
    const start = page.getByRole("button", { name: "更新する" });
    const failed = page.waitForEvent("requestfailed", (request) =>
      request.url().endsWith("/api/factory"),
    );
    await start.click();
    await expect(start).toBeHidden();
    await failed;

    // 予約が捨てられ、押す前と同じ状態で戻ってくる。
    down = false;

    await expect(start).toBeVisible({ timeout: NEXT_RELOAD_MS });
  });
});

test("the last sync is the one the server tells when a reload overtakes the answer to the press", async ({
  page,
}) => {
  const intake = (lastReadAt: string, reading: boolean) => {
    const read = { enabled: true, held: false, failures: [] };
    return {
      issues: { ...read, lastReadAt, reading },
      pullRequests: { ...read, lastReadAt, reading },
    };
  };
  let synced = LONG_AGO;
  await answerFactory(page, {
    parts: ({ settings }) => ({
      settings: { ...settings, issueIntake: true },
      githubIntake: intake(synced, false),
    }),
  });
  let pressed: Route | undefined;
  await page.route(
    (url) => url.pathname === "/api/github-intake",
    (route) => {
      pressed = route;
    },
  );
  await page.goto("/auto");
  const sync = page.getByRole("button", { name: "同期", exact: true });
  await sync.click();
  await expect.poll(() => pressed).toBeDefined();

  // 押した答えより先に、読み終えた後の状態が、定期の読み直しで届く。
  synced = new Date().toISOString();
  await page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/factory",
  );
  await expect(sync).toHaveAttribute("aria-disabled", "true");
  await page.waitForTimeout(500);
  await pressed?.fulfill({ json: intake(LONG_AGO, true) });

  await expect(sync).not.toHaveAttribute("aria-disabled", {
    timeout: NEXT_RELOAD_MS,
  });
  await page.mouse.move(0, 0);
  await sync.hover();
  await expect(page.getByRole("tooltip")).toContainText("最後の同期: たった今");
});

test("a notification that could not be shown is tried again on the next reload", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("notifications", "on");
    // 画面のないブラウザでは、許可を与えても、いつも拒否と答えるため。
    Object.defineProperty(Notification, "permission", {
      get: () => "granted",
    });
    // 見ているとみなされると、通知を出さないため。
    document.hasFocus = () => false;
    window.notifications = { refuses: true, refused: [], shown: [] };
    ServiceWorkerRegistration.prototype.showNotification = (
      _title,
      options,
    ) => {
      const { refuses, refused, shown } = window.notifications;
      (refuses ? refused : shown).push(options?.tag ?? "");
      return refuses ? Promise.reject(new Error("refused")) : Promise.resolve();
    };
  });
  // 人の出番が変わると、読み直しが済んだことを知らなくても、出し直すため。
  let attention: Factory["attention"] | undefined;
  await answerFactory(page, {
    parts: (body) => {
      attention ??= body.attention;
      return { attention };
    },
  });
  const reload = () =>
    page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/factory",
    );
  await page.goto("/auto");
  await expect
    .poll(() => page.evaluate(() => window.notifications.refused.length))
    .toBeGreaterThan(0);
  // 開いた直後の読み込みのやり直しと分けるため、次の読み直しが済むまで断り続ける。
  await reload();
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    window.notifications.refuses = false;
  });

  await expect
    .poll(() => page.evaluate(() => window.notifications.shown.length), {
      timeout: NEXT_RELOAD_MS,
    })
    .toBeGreaterThan(0);
});
