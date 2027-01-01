/**
 * 設計の確認を待つタスクが「確認待ち」と出ることと、承認を断られた知らせが、することまで読めることを確かめる。
 *
 * 見本のタスクには作業のフォルダがないので、承認は、本物のサーバーが断る。共有のサーバーの状態は変わらない。
 * 決まりの SSOT は、docs/ui/detail.md の「状態の操作」と、docs/ui/principles.md の「トースト」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

const DESIGN_GATE = "/items/:design-gate/runs";

const filtered = (...statuses: readonly string[]) =>
  `/?filter=${encodeURIComponent(
    JSON.stringify([{ field: "status", values: statuses }]),
  )}`;

// 設計の確認を待つタスクの行は、次にすることに「設計を確認」と出る。
const designRows = (page: Page) =>
  page.getByRole("main").getByText("設計を確認", { exact: true });

test("a task that waits for the design to be confirmed says so", async ({
  page,
}) => {
  await openScreen(page, showcasePath(DESIGN_GATE), /./);

  await expect(
    page.getByRole("main").getByText("状態: 確認待ち"),
  ).toBeVisible();
});

test("the notice and the stage of a design to be confirmed do not say that it is paused", async ({
  page,
}) => {
  await openScreen(page, showcasePath(DESIGN_GATE), /./);
  const main = page.getByRole("main");
  await expect(main.getByText("ここで確認待ち").first()).toBeAttached();

  await expect(main.locator("svg.lucide-circle-pause")).toHaveCount(0);
});

test("the search calls a design to be confirmed the same", async ({ page }) => {
  await openScreen(page, "/", "タスク");
  await page.keyboard.press("Control+k");

  await page
    .getByRole("combobox")
    .fill("注文の件数を、期間ごとに数えて見られるようにする");

  await expect(page.getByRole("option", { name: /確認待ち/ })).toBeVisible();
});

test("the filter of the tasks to confirm finds the designs", async ({
  page,
}) => {
  await openScreen(page, filtered("in_review", "reported"), "タスク");

  await expect(designRows(page).first()).toBeVisible();
});

test("the filter of the paused tasks leaves the designs out", async ({
  page,
}) => {
  await openScreen(page, filtered("paused"), "タスク");

  await expect(
    page.getByRole("group", { name: "絞り込みの条件" }),
  ).toBeVisible();
  await expect(designRows(page)).toHaveCount(0);
});

test.describe("a refused approval", () => {
  test.use({
    allowedErrors: {
      patterns: [{ text: /status of 409/, url: /\/api\/work-items\// }],
    },
  });

  for (const [name, viewport] of [
    ["a wide window", { width: 1280, height: 860 }],
    ["a phone", { width: 320, height: 640 }],
  ] as const) {
    test(`tells what to do to the end in ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openScreen(page, showcasePath(DESIGN_GATE), /./);

      await page.getByRole("button", { name: "この設計で進める" }).click();

      const notice = page.getByRole("listitem").filter({
        hasText: "中止してやり直してください。",
      });
      await expect(notice).toBeVisible();
      // 切った文も、DOM には全文がある。文の箱が、中身を隠していないことを測る。
      const hidden = await notice.evaluate((element) =>
        [...element.querySelectorAll("*")].some(
          (one) =>
            one.scrollHeight > one.clientHeight + 1 &&
            one.clientHeight > 0 &&
            getComputedStyle(one).overflow === "hidden",
        ),
      );
      expect(hidden).toBe(false);
    });
  }
});
