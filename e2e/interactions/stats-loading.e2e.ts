/**
 * 統計の数字を待つ間の見え方と、押す前に読み始めることを確かめる。
 *
 * 数字の応答は、ブラウザの側で止めて、テストの決めた時に返す。
 * 決まりの SSOT は docs/ui/principles.md の「ちらつかせない」と、docs/ui/stats.md の「場所」にある。
 */

import { findViolations } from "@e2e/accessibility";
import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

// 統計の数字の応答を止める口。`release` を呼ぶと、止めた分も、その後の分も、返るようになる。
async function holdNumbers(page: Page) {
  const asked: string[] = [];
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => url.pathname.startsWith("/api/metrics"),
    async (route) => {
      asked.push(new URL(route.request().url()).pathname);
      await released;
      await route.continue();
    },
  );
  return { asked, release };
}

const waiting = (page: Page) =>
  page.getByRole("progressbar", { name: "読み込み中" });
const sidebarLink = (page: Page, name: string) =>
  page
    .locator('[data-slot="sidebar"]')
    .getByRole("link", { name, exact: true });
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const firstNumber = (page: Page) =>
  page.getByRole("radio", { name: /^マージした PR / });

test("a long wait shows the frame of the statistics first, then the numbers", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const numbers = await holdNumbers(page);

  await sidebarLink(page, "統計").click();

  await expect(heading(page)).toHaveText("統計");
  await expect(waiting(page)).toHaveCount(1);
  await expect(sidebarLink(page, "統計")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(sidebarLink(page, "タスク")).not.toHaveAttribute("aria-current");
  await expect(firstNumber(page)).toHaveCount(0);
  expect(await findViolations(page)).toEqual([]);

  numbers.release();

  await expect(firstNumber(page)).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
  await expect(heading(page)).toBeFocused();
});

test("a quick answer opens the statistics without any sign of waiting", async ({
  page,
}) => {
  await page.clock.install();
  await openScreen(page, "/", "タスク");
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.querySelector('[role="progressbar"]') !== null) {
        document.documentElement.dataset["sawWaiting"] = "";
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  // 時計を止めて、待ちの長さを 0 にする。混んだ CI で、応答が遅れても変わらないようにするため。
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);

  await sidebarLink(page, "統計").click();

  await expect(firstNumber(page)).toBeVisible();
  await expect(page.locator("html[data-saw-waiting]")).toHaveCount(0);
});

test("the numbers take the place of the skeleton without moving the sections", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const numbers = await holdNumbers(page);
  const topOf = async (name: string) =>
    (await page.getByRole("heading", { level: 2, name }).boundingBox())?.y;
  await sidebarLink(page, "統計").click();
  await expect(waiting(page)).toBeVisible();
  // 骨組みの中身は読み上げに出さないので、役割ではなく、要素で探す。
  const inSkeleton = async (name: string) =>
    (await waiting(page).locator("h2", { hasText: name }).boundingBox())?.y;
  const before = [await inSkeleton("日ごとの推移"), await inSkeleton("品質")];

  numbers.release();
  await expect(firstNumber(page)).toBeVisible();

  expect([await topOf("日ごとの推移"), await topOf("品質")]).toEqual(before);
});

test("pointing at the link reads the numbers, and pressing it does not read them again", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const numbers = await holdNumbers(page);

  await sidebarLink(page, "統計").hover();
  await expect.poll(() => numbers.asked.length).toBe(2);
  await sidebarLink(page, "統計").click();
  await expect(waiting(page)).toBeVisible();
  numbers.release();

  await expect(firstNumber(page)).toBeVisible();
  expect(numbers.asked).toHaveLength(2);
});

test("choosing another period keeps the frame and the focus on the choice", async ({
  page,
}) => {
  await openScreen(page, "/stats/overview", "統計");
  await expect(firstNumber(page)).toBeVisible();
  const numbers = await holdNumbers(page);
  const period = page.getByRole("combobox", { name: "期間" });

  await period.click();
  await page.getByRole("option", { name: "直近7日" }).click();

  await expect(waiting(page)).toBeVisible();
  await expect(period).toHaveText("直近7日");
  await expect(period).toBeFocused();
  numbers.release();
  await expect(firstNumber(page)).toBeVisible();
  await expect(period).toBeFocused();
});

test.describe("when the numbers cannot be read", () => {
  test.use({
    allowedErrors: {
      patterns: [
        { text: /status of 400/, url: /\/api\/metrics/ },
        { text: /net::ERR_FAILED/, url: /\/api\// },
        { text: /^(?:RequestFailure|ServerUnreachable): /, url: /./ },
      ],
    },
  });

  test("the page of the error stands alone, without the frame", async ({
    page,
  }) => {
    await openScreen(page, "/", "タスク");
    await page.route(
      (url) => url.pathname.startsWith("/api/metrics"),
      (route) => route.fulfill({ status: 400, json: {} }),
    );

    await sidebarLink(page, "統計").click();

    await expect(heading(page)).toHaveText("問題が発生しました");
    await expect(heading(page)).toHaveCount(1);
  });

  test("the skeleton waits while the server is away, and the numbers come by themselves", async ({
    page,
  }) => {
    await openScreen(page, "/", "タスク");
    let away = true;
    await page.route(
      (url) => url.pathname.startsWith("/api/metrics"),
      (route) => (away ? route.abort() : route.continue()),
    );

    await sidebarLink(page, "統計").click();
    await expect(waiting(page)).toBeVisible();
    away = false;

    await expect(firstNumber(page)).toBeVisible();
  });
});
