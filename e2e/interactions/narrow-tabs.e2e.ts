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
