/**
 * 一覧のテストが、終わっていないタスクの数を変える道具。
 */

import type { Page } from "@playwright/test";

import type { WorkItemList } from "@/shared/api-types";

/**
 * 終わっていないタスクを、`visible` が答える数だけにする。残った元の Issue も出さない。
 *
 * @param page 差し替えるページ。
 * @param visible 見せる数。一覧の要求が届くたびに、サーバーへ渡す前に1回だけ呼ぶ。後で呼ぶと、答えと、呼ぶ側の見ている数がずれるため。
 */
export async function keepUnfinished(
  page: Page,
  visible: () => number,
): Promise<void> {
  await page.route(
    ({ pathname }) => pathname === "/api/work-items",
    async (route) => {
      const count = visible();
      const response = await route.fetch();
      const body: WorkItemList = await response.json();
      const items = body.items.slice(0, count);
      await route.fulfill({ response, json: { ...body, items } });
    },
  );
  await page.route(/\/api\/work-items\/leftover-issues$/, (route) =>
    route.fulfill({ json: { items: [] } }),
  );
}
