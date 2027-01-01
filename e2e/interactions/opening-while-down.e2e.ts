/**
 * サーバーが止まっている間に、タスクを開いたときの見え方を確かめる。
 *
 * 前に開いたタスクは、前の内容で開く。初めてのタスクは、前の画面のまま待ち、戻ったら開く。長引いたら、待っていることを伝える。
 * サーバーは止めず、ブラウザの側で要求を落とす。共有のサーバーの状態は変えない。
 * 決まりの SSOT は docs/ui/principles.md の「サーバーが止まっている間」にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import { LIVE_POLLING_INTERVAL_MS } from "@/client/features/factory/lib/live-polling";
import { UPDATE_OUTAGE_LIMIT_MS } from "@/client/features/factory/lib/update-outage";
import { UNREACHABLE_WAIT_MS } from "@/client/lib/reachable-retry";
import type { Factory } from "@/shared/api-types";

const ERROR = "問題が発生しました";
const WAITING = "更新が終わったら開きます";

// 前の画面のまま待つのを、やめるまでの長さ。
const GIVES_UP_MS = UNREACHABLE_WAIT_MS;
const RELOAD_MS = LIVE_POLLING_INTERVAL_MS;
// サーバーが戻らないとみなすまでの長さ。
const LOST_MS = UPDATE_OUTAGE_LIMIT_MS;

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

// 呼んでから、文が一度でも出たかを覚える。返す関数で、出なかったことを確かめる。
async function watchFor(page: Page, ...unwanted: readonly string[]) {
  await page.evaluate((texts) => {
    const seen = () => {
      const shown = document.body.textContent;
      if (texts.some((text) => shown.includes(text))) {
        document.documentElement.dataset["sawUnwanted"] = "";
      }
    };
    new MutationObserver(seen).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, unwanted);
  return () => expect(page.locator("html[data-saw-unwanted]")).toHaveCount(0);
}

const heading = (page: Page) => page.getByRole("heading", { level: 1 });

// 前の画面のまま待っていること。
async function expectWaiting(page: Page) {
  await expect(page.getByRole("progressbar")).toBeVisible();
  await expect(heading(page)).toHaveText("タスク");
}

// 前の移動の線が消えるまで待つ。
// 消えかけの線は、透けていても見えているとみなされる。残っている間に押すと、`expectWaiting` が、その線で通ってしまう。
async function expectSettled(page: Page) {
  await expect(page.getByRole("progressbar")).toHaveCount(0);
}

// サーバーが戻った後、待つ画面が、次の読み直しで開くこと。
// 時計を進めたときに、前の読み直しが終わっていないと、その回は飛ばされる。次は5秒後なので、開くまで進め直す。
async function expectOpensByItself(page: Page) {
  await expect(async () => {
    await page.clock.fastForward(RELOAD_MS);
    await expect(heading(page)).not.toHaveText(WAITING, { timeout: 1000 });
  }).toPass();
}

async function openList(page: Page) {
  // 長い待ちを、時計を進めて確かめるため。進めない間は、ふつうに進む。
  await page.clock.install();
  await page.goto("/");
  await expect(heading(page)).toHaveText("タスク");
  const row = page.getByRole("main").locator('a[href^="/items/"]').first();
  await expect(row).toBeVisible();
  await expectSettled(page);
  return row;
}

test.describe("while an update stops the server", () => {
  const update = { kind: "updating", tag: "v99.0.0" } as const;

  test("an item opened before shows what it showed, and the way back too", async ({
    page,
  }) => {
    const server = await serverOf(page, update);
    const row = await openList(page);
    const neverFails = await watchFor(page, ERROR);
    await row.click();
    await expect(heading(page)).not.toHaveText("タスク");
    const title = await heading(page).innerText();
    await page.goBack();
    await expect(heading(page)).toHaveText("タスク");
    server.stop();

    await row.click();
    // 待たずに開く。前の画面のまま待つ長さより、ずっと短い。
    await expect(heading(page)).toHaveText(title, { timeout: 2000 });

    await page.goBack();
    await expect(heading(page)).toHaveText("タスク", { timeout: 2000 });
    await neverFails();
  });

  test("an item never opened waits on the list and opens once the server is back", async ({
    page,
  }) => {
    const server = await serverOf(page, update);
    const row = await openList(page);
    const neverFails = await watchFor(page, ERROR);
    server.stop();

    await row.click();
    await expectWaiting(page);
    server.start();

    await expect(heading(page)).not.toHaveText("タスク");
    await expect(page).toHaveURL(/\/items\//);
    await neverFails();
  });

  test("a long wait says so, and still opens by itself", async ({ page }) => {
    const server = await serverOf(page, update);
    const row = await openList(page);
    const neverFails = await watchFor(page, ERROR);
    server.stop();

    await row.click();
    await expectWaiting(page);
    await page.clock.fastForward(GIVES_UP_MS);
    await expect(heading(page)).toHaveText(WAITING);
    server.start();

    await expectOpensByItself(page);
    await expect(heading(page)).toBeFocused();
    await neverFails();
  });

  test("a server that does not come back ends in the error page", async ({
    page,
  }) => {
    const server = await serverOf(page, update);
    const row = await openList(page);
    server.stop();
    await row.click();
    await expectWaiting(page);
    await page.clock.fastForward(GIVES_UP_MS);
    await expect(heading(page)).toHaveText(WAITING);
    // 更新で止まっているとみなすのは、続けて2回失敗してからである。
    await expect(async () => {
      await page.clock.fastForward(RELOAD_MS);
      await page.clock.fastForward(LOST_MS);
      await expect(heading(page)).toHaveText(ERROR, { timeout: 1000 });
    }).toPass();
  });

  test("the log of an item opened before waits too, and never claims to be empty", async ({
    page,
  }) => {
    const server = await serverOf(page, update);
    const row = await openList(page);
    await row.click();
    await expect(heading(page)).not.toHaveText("タスク");
    const title = await heading(page).innerText();
    await expectSettled(page);
    server.stop();

    await page.getByRole("link", { name: "作業ログ", exact: true }).click();
    await expect(page.getByRole("progressbar")).toBeVisible();
    await expect(heading(page)).toHaveText(title);
    await page.clock.fastForward(GIVES_UP_MS);

    await expect(heading(page)).toHaveText(WAITING);
    server.start();

    await expectOpensByItself(page);
    await expect(heading(page)).toHaveText(title);
  });

  test("reading the log again from the error page never claims that it is empty", async ({
    page,
  }) => {
    const server = await serverOf(page, { kind: "current" });
    const row = await openList(page);
    await row.click();
    await expect(heading(page)).not.toHaveText("タスク");
    await expectSettled(page);
    server.stop();
    await page.getByRole("link", { name: "作業ログ", exact: true }).click();
    await expect(page.getByRole("progressbar")).toBeVisible();
    await page.clock.fastForward(GIVES_UP_MS);
    await expect(heading(page)).toHaveText(ERROR);
    const neverEmpty = await watchFor(
      page,
      "作業ログはまだありません",
      "作業ログはありません",
    );

    await page.getByRole("button", { name: "再読み込み" }).click();
    await page.waitForTimeout(700);

    await neverEmpty();
  });
});

test.describe("when no update explains the silence", () => {
  test("an item never opened waits as long, then ends in the error page", async ({
    page,
  }) => {
    const server = await serverOf(page, { kind: "current" });
    const row = await openList(page);
    server.stop();
    const clickedAt = await page.evaluate(() => Date.now());

    await row.click();
    await expectWaiting(page);
    // やめる1秒前で、時計を止める。動かしたままだと、確かめる間に、遅い機械では残りの時間が過ぎてしまうため。
    await page.clock.pauseAt(clickedAt + GIVES_UP_MS - 1000);
    // 時計を進めたときに始まった確かめが、失敗し終わるまで待っても、まだ待っている。
    await page.waitForTimeout(700);
    await expectWaiting(page);
    await page.clock.resume();
    await page.clock.fastForward(1000);

    await expect(heading(page)).toHaveText(ERROR);
  });

  test("pressing the item again while it waits does not end the wait", async ({
    page,
  }) => {
    const server = await serverOf(page, { kind: "current" });
    const row = await openList(page);
    const neverFails = await watchFor(page, ERROR);
    server.stop();

    await row.dblclick();
    await expectWaiting(page);
    await row.click();
    // 確かめ(0.5秒ごと)を2回またぐ。
    await page.waitForTimeout(1200);
    await expectWaiting(page);
    server.start();

    await expect(heading(page)).not.toHaveText("タスク");
    await neverFails();
  });
});
