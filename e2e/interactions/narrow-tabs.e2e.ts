/**
 * 文字を大きくした狭い画面で、横へ流れるタブの行が、選ばれているタブを見せることを確かめる。
 *
 * ふつうの字の大きさでは、どの画面のタブも、幅 320px の1行に収まる。
 * 決まりの SSOT は docs/ui/principles.md の「タブ」にある。
 */

import { expect, test } from "@e2e/fixtures";

import { openScreen } from "./screen";

test.use({ viewport: { width: 320, height: 480 } });

test("the chosen tab is in sight when the row is wider than the screen", async ({
  page,
}) => {
  await openScreen(page, "/stats/overview", "統計");
  await page.addStyleTag({ content: "html { font-size: 200% }" });
  const row = page.getByRole("navigation", { name: "表示" });
  const last = row.getByRole("link", { name: "失敗" });
  await expect(last).not.toBeInViewport({ ratio: 1 });

  // 押すと、押す前に見える所へ流れてしまうので、画面を動かさない方法で移る。
  await last.evaluate((link) => {
    if (link instanceof HTMLElement) link.click();
  });

  await expect(page).toHaveURL(/\/stats\/failures$/);
  await expect(last).toBeInViewport({ ratio: 1 });
});
