/**
 * 確認のダイアログが、開いて、取り消して閉じられることを確かめる。
 *
 * 実行のボタンは押さない。確かめるのは、フォーカスと、取り消した後に何も変わらないことである。
 * 決まりの SSOT は docs/ui/detail.md の「PR を閉じるダイアログ」と、docs/ui/principles.md の「削除」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import { openScreen } from "./screen";

test("the dialog to close a pull request starts on Cancel and Escape returns to the button", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:review"),
    "商品の一覧に、在庫の数を出す",
  );
  const cancelItem = page.getByRole("button", { name: "中止", exact: true });

  // キーボードで開き、閉じた後に、フォーカスがこのボタンへ戻ることまで確かめる。
  await cancelItem.press("Enter");
  const dialog = page.getByRole("alertdialog", {
    name: "PR を閉じて中止しますか",
  });
  await expect(
    dialog.getByRole("button", { name: "キャンセル" }),
  ).toBeFocused();
  // 閉じる理由を選ぶまで、実行のボタンは押せない。
  await expect(
    dialog.getByRole("button", { name: "閉じて中止する" }),
  ).toBeDisabled();

  // 理由は、フォーカスして Space で選べる。この選びは、サーバーに送らない。
  const reason = dialog.getByRole("radio").first();
  await reason.focus();
  await page.keyboard.press("Space");
  await expect(reason).toBeChecked();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(cancelItem).toBeFocused();
});

test("Shift+Tab leaves the close reasons while none is chosen", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:review"),
    "商品の一覧に、在庫の数を出す",
  );
  await page.getByRole("button", { name: "中止", exact: true }).press("Enter");
  const dialog = page.getByRole("alertdialog", {
    name: "PR を閉じて中止しますか",
  });
  const cancel = dialog.getByRole("button", { name: "キャンセル" });
  const first = dialog.getByRole("radio").first();

  // 何も選んでいない組は、先頭の理由にだけ、選ばずに止まる。
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(first).toBeFocused();
  await expect(first).not.toBeChecked();

  // 組はダイアログの最初の止まり先なので、Shift+Tab は中を最後の「閉じて中止する」へ回す。
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "閉じて中止する" }),
  ).toBeFocused();
});

test("cancelling the confirmation to delete a product keeps the product", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/products/:blog/settings"),
    "ブログの設定",
  );
  const remove = page.getByRole("button", { name: "削除", exact: true });

  await remove.press("Enter");
  const dialog = page.getByRole("alertdialog", {
    name: "「ブログ」を削除しますか？",
  });
  await expect(
    dialog.getByRole("button", { name: "キャンセル" }),
  ).toBeFocused();
  await dialog.getByRole("button", { name: "キャンセル" }).click();

  await expect(dialog).toBeHidden();
  await expect(remove).toBeFocused();
  await expect(
    page
      .getByRole("navigation", { name: "メイン" })
      .getByRole("link", { name: "ブログ" }),
  ).toBeVisible();
});
