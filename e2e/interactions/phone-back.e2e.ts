/**
 * スマホの幅で、「戻る」が、開いている面だけを閉じることを確かめる。項目の足し引きの場合分けは、surface-history.small.test.ts にある。
 *
 * サーバーの状態は変えないので、ダイアログは送らずに閉じる。
 * 決まりの SSOT は docs/ui/principles.md の「スマホの「戻る」」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

test.use({ viewport: { width: 390, height: 844 } });

const IN_REVIEW = "商品の一覧に、在庫の数を出す";
const LAYERS = '[role="dialog"], [role="alertdialog"], [role="menu"]';

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, includeHidden: true });
const layers = (page: Page) => page.locator(LAYERS);
const bar = (page: Page) => page.getByRole("navigation", { name: "メイン" });
const filterButton = (page: Page) =>
  page.getByRole("button", { name: /^フィルター/ });

// 提案から一覧へ移った所にする。戻りすぎたら、提案が出る。
async function openListFromProposals(page: Page): Promise<void> {
  await openScreen(page, "/proposals", "提案");
  await bar(page).getByRole("link", { name: "タスク" }).click();
  await expect(heading(page, "タスク")).toBeVisible();
}

// 一覧から詳細へ移った所にする。
async function openTaskFromList(page: Page): Promise<void> {
  await openScreen(page, "/", "タスク");
  await page
    .getByRole("main")
    .locator(`a[href^="${showcasePath("/items/:review")}"]`)
    .first()
    .click();
  await expect(heading(page, IN_REVIEW)).toBeVisible();
}

for (const [name, open] of [
  [
    "the assistant",
    (page: Page) => page.getByRole("button", { name: "アシスタント" }).click(),
  ],
  [
    "the dialog to add a task",
    (page: Page) => page.getByRole("button", { name: "タスクを追加" }).click(),
  ],
  ["the filter", (page: Page) => filterButton(page).click()],
] as const) {
  test(`going back closes ${name} and stays on the screen`, async ({
    page,
  }) => {
    await openListFromProposals(page);
    await open(page);
    await expect(layers(page)).toHaveCount(1);

    await page.goBack();
    await expect(layers(page)).toHaveCount(0);
    await expect(heading(page, "タスク")).toBeVisible();

    await page.goBack();
    await expect(heading(page, "提案")).toBeVisible();
  });
}

test("going back closes the menu of a task and stays on the task", async ({
  page,
}) => {
  await openTaskFromList(page);
  await page.getByRole("button", { name: "その他の操作" }).click();
  await expect(page.getByRole("menuitem", { name: "編集" })).toBeVisible();

  await page.goBack();
  await expect(layers(page)).toHaveCount(0);
  await expect(heading(page, IN_REVIEW)).toBeVisible();

  await page.goBack();
  await expect(heading(page, "タスク")).toBeVisible();
});

test("a menu that leads to a dialog leaves one step to go back over", async ({
  page,
}) => {
  await openTaskFromList(page);
  await page.getByRole("button", { name: "その他の操作" }).click();
  await page.getByRole("menuitem", { name: "中止" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();

  await page.goBack();
  await expect(layers(page)).toHaveCount(0);
  await expect(heading(page, IN_REVIEW)).toBeVisible();

  await page.goBack();
  await expect(heading(page, "タスク")).toBeVisible();
});

test("a surface closed by its button leaves nothing to go back over", async ({
  page,
}) => {
  await openListFromProposals(page);
  await page.getByRole("button", { name: "タスクを追加" }).click();
  await page.getByRole("button", { name: "閉じる", exact: true }).click();
  await expect(layers(page)).toHaveCount(0);

  await page.goBack();

  await expect(heading(page, "提案")).toBeVisible();
});

test("going back in the filter goes one step back, and keeps the choice", async ({
  page,
}) => {
  await openListFromProposals(page);
  await filterButton(page).click();
  const root = page.getByRole("dialog", { name: "絞り込む" });
  await root.getByRole("button", { name: "種別" }).click();
  await page
    .getByRole("dialog", { name: "種別" })
    .getByRole("checkbox", { name: "不具合" })
    .click();
  await expect(page).toHaveURL(/filter=/);

  await page.goBack();
  await expect(root.getByRole("button", { name: "種別 不具合" })).toBeVisible();
  await page.goBack();
  await expect(layers(page)).toHaveCount(0);
  await expect(page).toHaveURL(/filter=/);
  await expect(
    page
      .getByRole("group", { name: "絞り込みの条件" })
      .getByRole("button", { name: "種別 不具合", exact: true }),
  ).toBeVisible();

  await page.goBack();
  await expect(heading(page, "提案")).toBeVisible();
});

test("a period chosen in a select stays, and leaves nothing to go back over", async ({
  page,
}) => {
  await openScreen(page, "/menu", "メニュー");
  await bar(page).getByRole("link", { name: "統計" }).click();
  await expect(heading(page, "統計")).toBeVisible();
  const period = page.getByRole("combobox", { name: "期間" });
  await period.click();
  await expect(page.getByRole("option")).toHaveCount(3);

  await page.goBack();
  await expect(page.getByRole("option")).toHaveCount(0);
  await expect(heading(page, "統計")).toBeVisible();

  await period.click();
  await page.getByRole("option", { name: "直近12週" }).click();
  await expect(period).toHaveText("直近12週");

  await page.goBack();
  await expect(heading(page, "メニュー")).toBeVisible();
});

test("a screen opened from a surface goes back to the screen under it", async ({
  page,
}) => {
  await openTaskFromList(page);
  await page.getByRole("button", { name: "項目を見る" }).click();
  await page
    .getByRole("dialog", { name: "項目" })
    .getByRole("link", { name: "ストア" })
    .click();
  await expect(heading(page, "ストア")).toBeVisible();

  await page.goBack();
  await expect(heading(page, IN_REVIEW)).toBeVisible();
  await expect(layers(page)).toHaveCount(0);

  await page.goBack();
  await expect(heading(page, "タスク")).toBeVisible();
});

test("a reload with a surface open leaves nothing to go back over", async ({
  page,
}) => {
  await openListFromProposals(page);
  await filterButton(page).click();
  await expect(layers(page)).toHaveCount(1);
  await page.reload();
  await expect(heading(page, "タスク")).toBeVisible();
  await expect(layers(page)).toHaveCount(0);

  await page.goBack();

  await expect(heading(page, "提案")).toBeVisible();
});

test("a surface that a swipe has slid away does not show its closing motion", async ({
  page,
}) => {
  await openListFromProposals(page);
  await filterButton(page).click();
  await expect(layers(page)).toHaveCount(1);
  // 端からのスワイプでは、ブラウザが自分で画面を動かし、そのことを知らせに書く。本物のスワイプは送れないので、知らせを書き換えてまねる。
  await page.evaluate(() =>
    Object.defineProperty(PopStateEvent.prototype, "hasUAVisualTransition", {
      get: () => true,
    }),
  );

  // せり上がり終えてから戻る。
  const sheet = page.locator("[data-sheet]");
  const top = async () => (await sheet.boundingBox())?.y ?? Number.NaN;
  let last = Number.NaN;
  await expect
    .poll(async () => {
      const before = last;
      last = await top();
      return last - before;
    })
    .toBe(0);

  // 戻ってから外れるまでの、面の上端の位置を、1フレームずつ集める。
  const tops = await page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const seen: number[] = [];
        const look = () => {
          const shown = document.querySelector("[data-sheet]");
          if (shown === null) {
            resolve(seen);
          } else {
            seen.push(shown.getBoundingClientRect().top);
            requestAnimationFrame(look);
          }
        };
        window.history.back();
        look();
      }),
  );

  // 下がる途中の位置には、一度も見えない。
  expect(tops.filter((y) => y > last + 1 && y < 844)).toEqual([]);
});

test("on a wide screen, going back leaves the screen as before", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openScreen(page, "/proposals", "提案");
  await page.getByRole("link", { name: "タスク" }).first().click();
  await expect(heading(page, "タスク")).toBeVisible();
  await page.getByRole("button", { name: "タスクを追加" }).first().click();
  await expect(layers(page)).toHaveCount(1);

  await page.goBack();

  await expect(heading(page, "提案")).toBeVisible();
});
