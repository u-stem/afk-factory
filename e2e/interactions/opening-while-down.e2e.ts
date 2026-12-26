/**
 * サーバーが止まっている間に、作業項目を開いたときの見え方を確かめる。
 *
 * 前に開いた項目は、前の内容で開く。初めての項目は、前の画面のまま待ち、戻ったら開く。長引いたら、待っていることを伝える。
 * サーバーは止めず、ブラウザの側で要求を落とす。共有のサーバーの状態は変えない。
 * 決まりの SSOT は docs/ui/principles.md の「サーバーが止まっている間」にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import type { Factory } from "@/shared/api-types";

const ERROR = "問題が発生しました";
const WAITING = "更新が終わったら開きます";

// 前の画面のまま待つ長さ(10秒)に、読み直しの間隔(5秒)の余裕を足した長さ。
const GIVES_UP_MS = 15_000;

// 落とした要求はブラウザが、画面を開けなかったことはルーターが、コンソールに書く。
test.use({
  allowedErrors: {
    patterns: [
      { text: /net::ERR_FAILED/, url: /\/api\// },
      { text: /^ServerUnreachable: /, url: /./ },
    ],
  },
});

// サーバーを止めたことにする口。`updating` なら、最後に見た状態を、更新中にする。
async function serverOf(page: Page, update: Factory["update"]) {
  let down = false;
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      if (down) {
        await route.abort();
        return;
      }
      if (new URL(route.request().url()).pathname !== "/api/factory") {
        await route.continue();
        return;
      }
      const response = await route.fetch();
      const body: Factory = await response.json();
      await route.fulfill({ response, json: { ...body, update } });
    },
  );
  return {
    stop: () => {
      down = true;
    },
    start: () => {
      down = false;
    },
  };
}

// 開いてから今までに、エラーの画面が一度でも出たかを覚える。
async function watchForError(page: Page) {
  await page.evaluate((text) => {
    const seen = () => {
      if (document.body.textContent.includes(text)) {
        document.documentElement.dataset["sawError"] = "";
      }
    };
    new MutationObserver(seen).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, ERROR);
  return () => expect(page.locator("html[data-saw-error]")).toHaveCount(0);
}

const heading = (page: Page) => page.getByRole("heading", { level: 1 });

async function openList(page: Page) {
  await page.goto("/auto");
  await expect(heading(page)).toHaveText("作業項目");
  const row = page.getByRole("main").locator('a[href^="/items/"]').first();
  await expect(row).toBeVisible();
  return row;
}

test.describe("while an update stops the server", () => {
  const update = { kind: "updating", tag: "v99.0.0" } as const;

  test("an item opened before shows what it showed, and the way back too", async ({
    page,
  }) => {
    const server = await serverOf(page, update);
    const row = await openList(page);
    const neverFails = await watchForError(page);
    await row.click();
    await expect(heading(page)).not.toHaveText("作業項目");
    const title = await heading(page).innerText();
    await page.goBack();
    await expect(heading(page)).toHaveText("作業項目");
    server.stop();

    await row.click();
    // 待たずに開く。前の画面のまま待つ長さより、ずっと短い。
    await expect(heading(page)).toHaveText(title, { timeout: 2000 });

    await page.goBack();
    await expect(heading(page)).toHaveText("作業項目", { timeout: 2000 });
    await neverFails();
  });

  test("an item never opened waits on the list and opens once the server is back", async ({
    page,
  }) => {
    const server = await serverOf(page, update);
    const row = await openList(page);
    const neverFails = await watchForError(page);
    server.stop();

    await row.click();
    await expect(page.getByRole("progressbar")).toBeVisible();
    await expect(heading(page)).toHaveText("作業項目");
    server.start();

    await expect(heading(page)).not.toHaveText("作業項目", { timeout: 3000 });
    await expect(page).toHaveURL(/\/items\//);
    await neverFails();
  });

  test("a long wait says so, and still opens by itself", async ({ page }) => {
    const server = await serverOf(page, update);
    const row = await openList(page);
    const neverFails = await watchForError(page);
    server.stop();

    await row.click();
    await expect(heading(page)).toHaveText(WAITING, { timeout: GIVES_UP_MS });
    server.start();

    await expect(heading(page)).not.toHaveText(WAITING, {
      timeout: GIVES_UP_MS,
    });
    await expect(heading(page)).toBeFocused();
    await neverFails();
  });
});

test("an item never opened ends in the error page when no update explains the silence", async ({
  page,
}) => {
  const server = await serverOf(page, { kind: "current" });
  const row = await openList(page);
  server.stop();

  await row.click();

  await expect(heading(page)).toHaveText(ERROR, { timeout: GIVES_UP_MS });
});
