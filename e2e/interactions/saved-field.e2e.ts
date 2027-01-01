/**
 * 「保存」で保存する1行の欄が、画面を読み直せないときも、保存した文字を見せることを確かめる。
 *
 * サーバーの状態は変えないので、保存の応答は差し替える。
 * 決まりの SSOT は、docs/ui/principles.md の、読み直しに失敗したときの決まりにある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import { openScreen } from "./screen";

test.use({
  allowedErrors: {
    patterns: [{ text: /status of 400/, url: /\/api\/products\// }],
  },
});

test("a saved name stays in the field when the screen cannot be read again", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/products/:blog/settings"), /ブログ/);
  await page.route(/\/api\/products\/[^/]+$/, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 400, json: {} })
      : route.fulfill({ status: 204 }),
  );
  const name = page.getByRole("textbox", { name: "名前" });

  await name.fill("店のブログ");
  await page.keyboard.press("Enter");

  await expect(page.getByText("保存しました。")).toBeAttached();
  await expect(name).toHaveValue("店のブログ");
});
