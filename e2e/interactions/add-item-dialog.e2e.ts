/**
 * 作業項目の追加のダイアログの、キーボードの操作と、送らない入力の扱いを確かめる。
 *
 * 追加は送らない。サーバーの状態を変えないので、共有のサーバーで流せる。
 * 決まりの SSOT は docs/ui/principles.md の「ダイアログ」と「下書きと破棄」にある。
 */

import { expect, test } from "@e2e/fixtures";

import { openScreen } from "./screen";

test.beforeEach(async ({ page }) => {
  await openScreen(page, "/attention", "作業項目");
});

test("Tab stays inside the dialog and Escape returns focus to the button", async ({
  page,
}) => {
  const trigger = page.getByRole("button", { name: "項目を追加" });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toBeFocused();

  // 欄の数より多く押して、一周しても、外へ出ないことを確かめる。
  for (let presses = 0; presses < 20; presses++) {
    await page.keyboard.press("Tab");
    await expect(dialog.locator(":focus")).toHaveCount(1);
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test.describe("sending an empty title", () => {
  // サーバーが、空のタイトルを 400 で断る。ブラウザが、その応答を console.error に出す。
  test.use({ allowedErrors: [/status of 400/] });

  test("shows the required message and keeps the dialog open", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "項目を追加" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "作業項目を追加" });

    await dialog.getByRole("button", { name: "追加", exact: true }).click();

    await expect(dialog.getByText("入力してください。")).toBeVisible();
    await expect(
      dialog.getByRole("textbox", { name: "タイトル" }),
    ).toHaveAttribute("aria-invalid", "true");
  });
});

test("a typed title is kept as a draft when the dialog is closed", async ({
  page,
}) => {
  const trigger = page.getByRole("button", { name: "項目を追加" });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await dialog
    .getByRole("textbox", { name: "タイトル" })
    .fill("下書きのタイトル");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await trigger.press("Enter");

  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toHaveValue(
    "下書きのタイトル",
  );
});
