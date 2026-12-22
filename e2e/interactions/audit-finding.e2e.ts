/**
 * 監査の指摘の「不具合の項目を足す」が、用意した入力で、追加のダイアログを開くことを確かめる。
 *
 * 追加は送らない。サーバーの状態を変えないので、共有のサーバーで流せる。
 * 決まりの SSOT は docs/ui/detail.md の「不具合の項目を足す」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import { openScreen } from "./screen";

test("the action under a finding about the product code opens the add dialog for a defect with its cause", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:audit/result"),
    "マージ済みの PR の監査: acme/store-web#105",
  );
  // 指摘は3件あり、直す所がファクトリーの仕組みだけの1件を除いて、ボタンは2つである。
  const actions = page.getByRole("button", { name: "不具合の項目を足す" });
  await expect(actions).toHaveCount(2);
  const action = actions.last();

  await action.press("Enter");

  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await expect(dialog.getByRole("radio", { name: "不具合" })).toBeChecked();
  // 原因は、監査した PR を作った項目(見本の postMergeFailed)である。
  await expect(
    dialog.getByRole("combobox", { name: /原因の項目/ }),
  ).toContainText("カートの合計を、割引のあとの額で出す");
  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toHaveValue(
    "割引後の小計が5,000円ちょうどのとき、送料が付く",
  );

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(action).toBeFocused();
});
