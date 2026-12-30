/**
 * 文字の大きさが、スマホの幅でだけ、iPhone の標準に近い大きさになることを確かめる。
 *
 * 決まりの SSOT は docs/ui/principles.md の「文字の大きさ」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Locator, Page } from "@playwright/test";

import { openScreen } from "./screen";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

const sizeOf = (element: Locator) =>
  element.evaluate((node) => getComputedStyle(node).fontSize);

const rowTitle = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("link", { name: /^注文の API で、割引コード/ })
    .first();

for (const [screen, viewport, title, state] of [
  ["a phone", PHONE, "16px", "14px"],
  ["a wide screen", DESKTOP, "14px", "12.5px"],
] as const) {
  test(`a row of the list reads at its own size on ${screen}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openScreen(page, "/", "タスク");

    expect(await sizeOf(rowTitle(page))).toBe(title);
    expect(
      await sizeOf(
        page.getByRole("main").getByText("入力待ち", { exact: true }).first(),
      ),
    ).toBe(state);
  });
}

for (const [screen, viewport, heading, note] of [
  ["a phone", PHONE, "17px", "15px"],
  ["a wide screen", DESKTOP, "14px", "13px"],
] as const) {
  test(`the settings read at the standard size on ${screen}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openScreen(page, "/settings/general", /./);

    expect(
      await sizeOf(page.getByRole("heading", { name: "アクセント色" })),
    ).toBe(heading);
    expect(
      await sizeOf(
        page
          .locator("main p", { hasText: "対応が必要になったら通知します" })
          .first(),
      ),
    ).toBe(note);
  });
}

test("a description reads at the standard size on a phone", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openScreen(page, showcasePath("/items/:merged"), /./);

  expect(await sizeOf(page.locator("main .prose").first())).toBe("17px");
});
