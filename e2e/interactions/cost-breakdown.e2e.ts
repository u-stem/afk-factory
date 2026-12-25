/**
 * 成功した回を、キーボードで開いて、工程ごとの費用の内訳を読む操作を確かめる。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import { openScreen } from "./screen";

test("a succeeded attempt opens with Enter to show the cost of each step", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:review/runs"),
    "商品の一覧に、在庫の数を出す",
  );
  const toggle = page.getByRole("button", { name: /^1回目.*成功/ });
  const breakdown = page.getByRole("table", { name: "費用の内訳" });
  // 一番新しい回は、開いた状態から始まる。
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(breakdown).toBeHidden();

  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(
    breakdown.getByRole("row", {
      name: /^実装 claude-opus-5-6 · effort medium/,
    }),
  ).toContainText("$2.30");
  await expect(
    breakdown.getByRole("row", { name: /^本文の確かめ/ }),
  ).toContainText("記録なし");
  await expect(
    breakdown.getByRole("row", { name: /^内訳の記録なし/ }),
  ).toContainText("$0.22");
});
