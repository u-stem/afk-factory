/**
 * 設定の目次で、ページを移れることを確かめる。広い幅では左の列、中くらいの幅では選択欄、スマホの幅では目次だけの画面である。
 *
 * 決まりの SSOT は docs/ui/settings.md の「目次」にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

const list = (page: Page) =>
  page.getByRole("navigation", { name: "設定のページ" });

test("the settings open at their first page, and the list keeps the focus while it moves", async ({
  page,
}) => {
  await openScreen(page, "/settings", "設定");
  await expect(page).toHaveURL(/\/settings\/general$/);

  const review = list(page).getByRole("link", { name: "レビュー" });
  await review.press("Enter");

  await expect(page).toHaveURL(/\/settings\/review$/);
  await expect(
    page.getByRole("heading", { level: 2, name: "レビュー" }),
  ).toBeVisible();
  await expect(review).toBeFocused();
  await expect(review).toHaveAttribute("aria-current", "page");
});

test("a window too narrow for the column moves with a select", async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await openScreen(page, "/settings/work", "設定");
  await expect(list(page)).toBeHidden();

  const select = page.getByRole("combobox", { name: "設定のページ" });
  await select.press("Enter");
  await page.getByRole("option", { name: "上限" }).press("Enter");

  await expect(page).toHaveURL(/\/settings\/limits$/);
  await expect(select).toHaveText("上限");
  await expect(select).toBeFocused();
});

test("on a phone width the list is a screen of its own, and going back returns to the row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, "/settings", "設定");
  const work = list(page).getByRole("link", { name: "作業" });

  await work.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: "作業" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "設定に戻る" }).press("Enter");
  await expect(page).toHaveURL(/\/settings$/);
  await expect(work).toBeFocused();
});

test("a page opened directly on a phone width climbs to the list", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, "/settings/limits", "上限");

  await page.getByRole("link", { name: "設定に戻る" }).press("Enter");

  await expect(page).toHaveURL(/\/settings$/);
  await expect(
    page.getByRole("link", { name: "メニューに戻る" }),
  ).toBeVisible();
});

test("what is typed stays when the window crosses the widths", async ({
  page,
}) => {
  await openScreen(page, "/settings/github", "設定");
  const label = page.getByRole("textbox", { name: /^Issue と PR のラベル/ });
  await label.fill("draft");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("heading", { level: 1, name: "GitHub" }),
  ).toBeVisible();
  await expect(label).toHaveValue("draft");

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(list(page)).toBeVisible();
  await expect(label).toHaveValue("draft");
});

test("the notifications lead to the moments they are sent", async ({
  page,
}) => {
  await openScreen(page, "/settings/general", "設定");

  await page.getByRole("link", { name: "どんなときに届くか" }).press("Enter");

  await expect(page).toHaveURL(/\/docs\/notifications#/);
  await expect(
    page.getByRole("heading", { level: 2, name: "通知が出るとき" }),
  ).toBeInViewport();
});
