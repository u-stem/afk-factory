/**
 * 作業項目の追加のダイアログの、キーボードの操作と、送らない入力の扱いと、足す前の確かめの答えを確かめる。
 *
 * 追加は送らない。サーバーの状態を変えないので、共有のサーバーで流せる。
 * 決まりの SSOT は docs/ui/principles.md の「ダイアログ」と「下書きと破棄」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { READINESS_MISSING_TEXTS } from "@tools/fakes/fake-claude";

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
  // 許すのは、追加の API への 400 だけである。ほかの要求の 400 は、失敗にする。
  test.use({
    allowedErrors: {
      patterns: [{ text: /status of 400/, url: /\/api\/work-items$/ }],
    },
  });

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

test("a typed title is kept as a draft after the dialog is closed and the page reloaded", async ({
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
  // 再読み込みを挟み、メモリではなく、localStorage から戻ることを確かめる。
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: "作業項目" }),
  ).toBeVisible();

  await trigger.press("Enter");

  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toHaveValue(
    "下書きのタイトル",
  );
});

// 確かめは、項目を保存しない。確かめの答えは、偽の claude が作る。
test("the readiness check shows what the fake claude found missing", async ({
  page,
}) => {
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await dialog
    .getByRole("textbox", { name: "タイトル" })
    .fill("検索を速くする");

  await dialog.getByRole("button", { name: "不足を確かめる" }).click();

  await expect(dialog.getByText(READINESS_MISSING_TEXTS[0])).toBeVisible();
});

test("the factory chooses the flow until a document is picked", async ({
  page,
}) => {
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  const factory = dialog.getByRole("checkbox", {
    name: "ファクトリーに任せる",
  });
  const requirements = dialog.getByRole("checkbox", { name: "要件を決める" });
  await expect(factory).toBeChecked();
  await expect(factory).toHaveAccessibleDescription("着手の前に選びます");

  await requirements.press("Space");
  await expect(requirements).toBeChecked();
  await expect(factory).not.toBeChecked();

  // 入れ直すと、選びは空で見え、切ると、切る前の選びに戻る。
  await factory.press("Space");
  await expect(requirements).not.toBeChecked();
  await factory.press("Space");
  await expect(requirements).toBeChecked();
});

test("the dialog hides the choice of the factory for an investigation", async ({
  page,
}) => {
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });

  await dialog.getByRole("radio", { name: "調査" }).click();

  await expect(
    dialog.getByRole("checkbox", { name: "ファクトリーに任せる" }),
  ).toBeHidden();
});
