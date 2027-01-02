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
// `path` は、止める応答のパスの先頭である。
async function holdNumbers(page: Page, path = "/api/metrics") {
  const asked: string[] = [];
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => url.pathname.startsWith(path),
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

// 骨組みと数字が、一度でも同時に出たら、`html` に印を残す。
// 同時に出るのは、骨組みを残す短い間(`SKELETON_TIMING`)だけなので、後から見るのでは間に合わない。
async function watchForBoth(page: Page) {
  await page.evaluate(() => {
    new MutationObserver(() => {
      const main = document.querySelector("main");
      if (
        main?.querySelector('[role="progressbar"]') &&
        main.querySelector('[role="radio"]')
      ) {
        document.documentElement.dataset["sawBoth"] = "";
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  return page.locator("html[data-saw-both]");
}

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

test("the numbers take the place of the skeleton without moving anything", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const numbers = await holdNumbers(page);
  await sidebarLink(page, "統計").click();
  await expect(waiting(page)).toBeVisible();
  // 骨組みの中身は読み上げに出さないので、役割ではなく、文字で探す。
  const placesOf = async () => {
    const main = page.getByRole("main");
    return Promise.all(
      ["マージした PR", "日ごとの推移", "調査と監査", "予期しない停止"].map(
        async (text) => (await main.getByText(text).first().boundingBox())?.y,
      ),
    );
  };
  const before = await placesOf();

  numbers.release();
  await expect(firstNumber(page)).toBeVisible();

  expect(await placesOf()).toEqual(before);
});

test("the numbers never stand below the skeleton while it stays", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const numbers = await holdNumbers(page);
  const both = await watchForBoth(page);
  await sidebarLink(page, "統計").click();
  await expect(waiting(page)).toBeVisible();

  numbers.release();
  await expect(firstNumber(page)).toBeVisible();

  await expect(both).toHaveCount(0);
});

test("the numbers of the quality never stand below the skeleton while the audits are read", async ({
  page,
}) => {
  await openScreen(page, "/stats/overview", "統計");
  const audits = await holdNumbers(page, "/api/audit-proposals");
  const both = await watchForBoth(page);
  await page.getByRole("link", { name: "品質", exact: true }).click();
  await expect(waiting(page)).toBeVisible();

  audits.release();
  await expect(page.getByRole("main").getByRole("radio").first()).toBeVisible();

  await expect(both).toHaveCount(0);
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
        { text: /status of 400/, url: /\/api\/(?:metrics|audit-proposals)/ },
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

  test("the error of the audits takes the place of the skeleton", async ({
    page,
  }) => {
    await openScreen(page, "/stats/overview", "統計");
    await page.route(
      (url) => url.pathname.startsWith("/api/audit-proposals"),
      (route) => route.fulfill({ status: 400, json: {} }),
    );

    await page.getByRole("link", { name: "品質", exact: true }).click();

    await expect(page.getByText("問題が発生しました")).toBeVisible();
    await expect(waiting(page)).toHaveCount(0);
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
