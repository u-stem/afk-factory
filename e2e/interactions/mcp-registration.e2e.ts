/**
 * 設定の「MCP」のページの「コピー」が、画面で伏せた鍵ではなく、本物の鍵の入った形を写すことを確かめる。
 *
 * 決まりの SSOT は docs/ui/settings.md にある。
 */

import { expect, test } from "@e2e/fixtures";
import { readServer } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const registration = (page: Page) =>
  page.locator("code").filter({ hasText: "claude mcp add" });
const header = () => `Authorization: Bearer ${readServer().accessKey}`;

test("the copy button writes the registration with the key that the screen hides", async ({
  page,
}) => {
  await openScreen(page, "/settings/mcp", "設定");
  await expect(registration(page)).not.toContainText(readServer().accessKey);

  await page.getByRole("button", { name: "コピー" }).press("Enter");

  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain(header());
});

test("a copy that fails shows the registration with the key and selects it", async ({
  page,
}) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error("refused"));
  });
  await openScreen(page, "/settings/mcp", "設定");

  await page.getByRole("button", { name: "コピー" }).press("Enter");

  await expect(registration(page)).toContainText(header());
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toContain(header());
});
