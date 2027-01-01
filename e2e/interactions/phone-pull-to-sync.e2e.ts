/**
 * スマホの幅で、タスクの一覧の先頭を下へ引いて離すと、GitHub と同期することを確かめる。
 * 引けるので、上の帯の「同期」は、読めなかったものがあるときと、キーボードで選んだときだけ見せる。
 *
 * 引く長さの境目は、pull-to-sync.small.test.ts にある。同期そのものは、github-sync.e2e.ts が本物のサーバーで確かめる。
 * ここでは、同期の頼みと、ファクトリーの状態の答えを、ブラウザの側で差し替える。共有のサーバーの状態は変えない。
 * 決まりの SSOT は docs/ui/list.md の「引いて同期する」にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import type { GithubIntake } from "@/shared/api-types";

import { answerFactory } from "./factory-answer";
import { drawFinger } from "./finger";
import { openScreen } from "./screen";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const START = { x: 200, y: 330 };
const SHORT = { x: 200, y: 390 };
const FAR = { x: 200, y: 520 };

const pullArea = (page: Page) => page.locator("[data-slot=sync-pull]");
const openHeight = async (page: Page) =>
  (await pullArea(page).boundingBox())?.height ?? -1;
const syncButton = (page: Page) =>
  page.getByRole("button", { name: "同期", exact: true });
// 見えないときも、読み上げのために、1px の大きさで残る。
const buttonWidth = async (page: Page) =>
  (await syncButton(page).boundingBox())?.width ?? -1;
const expectClosed = (page: Page) =>
  expect.poll(() => openHeight(page)).toBe(0);

// 「Issue からの追加」が入っていて、3分前に同期したファクトリーにする。頼んだ同期は、`finish` を呼ぶまで読み終わらない。
async function syncingFactory(
  page: Page,
  {
    held = false,
    failures = [],
  }: {
    readonly held?: boolean;
    readonly failures?: GithubIntake["issues"]["failures"];
  } = {},
) {
  let lastReadAt = new Date(Date.now() - 3 * 60_000 - 5_000).toISOString();
  let reading = false;
  let requests = 0;
  const intake = (real: GithubIntake): GithubIntake => ({
    ...real,
    issues: {
      ...real.issues,
      enabled: true,
      held,
      reading,
      lastReadAt,
      failed: failures.length > 0,
      failures,
    },
  });
  let latest: GithubIntake | undefined;
  await answerFactory(page, {
    parts: (body) => {
      latest = intake(body.githubIntake);
      return {
        githubIntake: latest,
        settings: {
          ...body.settings,
          issueIntake: true,
          pullRequestReview: false,
        },
      };
    },
  });
  await page.route(
    (url) => url.pathname === "/api/github-intake",
    async (route) => {
      requests += 1;
      reading = !held;
      if (latest === undefined) throw new Error("the factory was not read");
      await route.fulfill({ json: intake(latest) });
    },
  );
  return {
    requests: () => requests,
    finish: () => {
      reading = false;
      lastReadAt = new Date().toISOString();
    },
  };
}

test("pulling the list shows the last sync, and letting go syncs", async ({
  page,
}) => {
  const factory = await syncingFactory(page);
  await openScreen(page, "/", "タスク");

  await drawFinger(page, START, FAR, 16, async () => {
    await expect(pullArea(page)).toContainText("最後の同期: 3分前");
    expect(factory.requests()).toBe(0);
  });

  await expect(pullArea(page)).toContainText("同期しています");
  await expect.poll(factory.requests).toBe(1);
  // 押しただけとみなして、指の下の行を開かない。
  expect(new URL(page.url()).pathname).toBe("/");

  factory.finish();
  await expect(pullArea(page)).toContainText("最後の同期: たった今", {
    timeout: 15_000,
  });
  await expectClosed(page);
});

test("a short pull shows the last sync and closes without a sync", async ({
  page,
}) => {
  const factory = await syncingFactory(page);
  await openScreen(page, "/", "タスク");

  await drawFinger(page, START, SHORT, 16, async () => {
    await expect(pullArea(page)).toContainText("最後の同期: 3分前");
    // 高さは、文より後の描画で付く。
    await expect.poll(() => openHeight(page)).toBeGreaterThan(20);
  });

  await expectClosed(page);
  expect(factory.requests()).toBe(0);
});

test("a list scrolled halfway scrolls back instead of syncing", async ({
  page,
}) => {
  const factory = await syncingFactory(page);
  await openScreen(page, "/", "タスク");
  await page.evaluate(() => window.scrollTo(0, 600));

  await drawFinger(page, START, FAR, 16, async () => {
    expect(await openHeight(page)).toBe(0);
  });

  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeLessThan(600);
  expect(factory.requests()).toBe(0);
});

test("the area stays open while the list is scrolled, so that no row jumps", async ({
  page,
}) => {
  const factory = await syncingFactory(page);
  await openScreen(page, "/", "タスク");
  await drawFinger(page, START, FAR);
  await expect(pullArea(page)).toContainText("同期しています");
  await page.evaluate(() => window.scrollTo(0, 600));

  factory.finish();
  await expect(pullArea(page)).toContainText("最後の同期: たった今", {
    timeout: 15_000,
  });
  // 閉じるまでの長さ(0.8秒)を過ぎても、開いたままである。
  await page.waitForTimeout(1_200);
  expect(await openHeight(page)).toBeGreaterThan(50);

  await page.evaluate(() => window.scrollTo(0, 0));
  await expectClosed(page);
});

test("while the work is held, the pull tells that it waits", async ({
  page,
}) => {
  await syncingFactory(page, { held: true });
  await openScreen(page, "/", "タスク");

  await drawFinger(page, START, SHORT, 16, async () => {
    await expect(pullArea(page)).toContainText(
      "新しい作業を止めているので、止めが解けてから同期します",
    );
  });

  await expectClosed(page);
});

test("with reduced motion, the pull still syncs, without turning the icon", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const factory = await syncingFactory(page);
  await openScreen(page, "/", "タスク");

  await drawFinger(page, START, FAR);

  await expect(pullArea(page)).toContainText("同期しています");
  await expect(pullArea(page).locator(".animate-spin")).toHaveCount(0);
  factory.finish();
  // 読み終えたことは、次の読み直しまで画面に届かない。
  await expect(pullArea(page)).toContainText("最後の同期: たった今", {
    timeout: 15_000,
  });
  await expectClosed(page);
});

test("on a wide screen, a finger does not pull the list", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 844 });
  const factory = await syncingFactory(page);
  await openScreen(page, "/", "タスク");

  await drawFinger(page, { x: 600, y: 330 }, { x: 600, y: 520 });

  await expect(pullArea(page)).toBeHidden();
  expect(factory.requests()).toBe(0);
});

test("nothing can be pulled where there is nothing to sync", async ({
  page,
}) => {
  await openScreen(page, "/proposals", "提案");

  await expect(pullArea(page)).toHaveCount(0);
});

test("the top bar shows no sync button, which screen readers and keyboards still reach", async ({
  page,
}) => {
  const factory = await syncingFactory(page);
  await openScreen(page, "/", "タスク");

  await expect(syncButton(page)).toHaveAccessibleDescription(
    "最後の同期: 3分前",
  );
  expect(await buttonWidth(page)).toBeLessThanOrEqual(1);

  const add = page.getByRole("button", { name: "タスクを追加" }).first();
  await add.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(syncButton(page)).toBeFocused();
  expect(await buttonWidth(page)).toBe(44);
  await page.keyboard.press("Enter");
  await expect.poll(factory.requests).toBe(1);
});

test("a source that could not be read brings the button back, and a sync tells the reason", async ({
  page,
}) => {
  const factory = await syncingFactory(page, {
    failures: [
      { target: "repository", name: "acme/blog", reason: "gh_network" },
    ],
  });
  await openScreen(page, "/", "タスク");
  await expect.poll(() => buttonWidth(page)).toBe(44);

  await syncButton(page).tap();
  await expect.poll(factory.requests).toBe(1);
  factory.finish();

  await expect(
    page.getByText(
      "同期できなかったものがあります。acme/blog: GitHub に接続できません",
    ),
  ).toBeVisible();
});
