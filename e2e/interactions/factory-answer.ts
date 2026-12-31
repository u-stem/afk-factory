/** ファクトリーの状態の答えを差し替える道具。 */

import type { Page } from "@playwright/test";

import type { Factory } from "@/shared/api-types";

/**
 * ファクトリーの状態の答えの一部を、ブラウザの側で替える。共有のサーバーの状態は変えない。
 *
 * @param page 開くページ。開く前に呼ぶ。
 * @param options.parts 本物の答えから、替える部分を作る。読み直すたびに呼ぶ。
 * @param options.fails true を返す間は、つながらなかったことにする。
 */
export async function answerFactory(
  page: Page,
  options: {
    readonly parts: (body: Factory) => object;
    readonly fails?: () => boolean;
  },
): Promise<void> {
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
