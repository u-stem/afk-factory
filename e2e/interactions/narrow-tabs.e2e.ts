/**
 * 狭い幅で横へ流れるタブの行が、選ばれているタブを見せることを確かめる。
 *
 * 決まりの SSOT は docs/ui/principles.md の「タブ」にある。
 */

import { expect, test } from "@e2e/fixtures";

import { openScreen } from "./screen";

test.use({ viewport: { width: 320, height: 480 } });

test("the chosen tab is in sight when the row is wider than the screen", async ({
  page,
}) => {
  await openScreen(page, "/settings/mcp", "設定");

  await expect(
    page
      .getByRole("navigation", { name: "設定のページ" })
      .getByRole("link", { name: "MCP" }),
  ).toBeInViewport({ ratio: 1 });
});

test("the next tab peeks out at the edge of a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, "/settings", "設定");
  const last = page
    .getByRole("navigation", { name: "設定のページ" })
    .getByRole("link", { name: "デバイス" });

  // 続きのタブの名前が、途中まで見えていること。見えないと、流せることが分からない。
  const shown = await last.evaluate((link) => {
    const text = document.createRange();
    // 文字だけを測る。リンクの中には、地と下線の要素もあり、文字より広い。
    const words = document
      .createTreeWalker(link, NodeFilter.SHOW_TEXT)
      .nextNode();
    if (words === null) throw new Error("the tab has no text");
    text.selectNodeContents(words);
    const row = link.closest("ul")?.getBoundingClientRect();
    return (row?.right ?? 0) - text.getBoundingClientRect().left;
  });

  expect(shown).toBeGreaterThan(8);
});
