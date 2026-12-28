/**
 * 監査の指摘の「不具合のタスクを足す」が、用意した入力で、追加のダイアログを開くことを確かめる。
 *
 * 追加の要求は、サーバーに届けず、テストが答える。サーバーの状態を変えないので、共有のサーバーで流せる。
 * 決まりの SSOT は docs/ui/detail.md の「不具合のタスクを足す」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import { chooseFiles, pngFile } from "./image-input";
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
  const actions = page.getByRole("button", { name: "不具合のタスクを足す" });
  await expect(actions).toHaveCount(2);
  const action = actions.last();

  await action.press("Enter");

  const dialog = page.getByRole("dialog", { name: "タスクを追加" });
  await expect(
    dialog.getByRole("button", { name: "種別: 不具合" }),
  ).toBeVisible();
  // 引用が、監査のエージェントが書いた文であることを、見せる。
  await expect(
    dialog.getByText(/引用は監査のエージェントが書いた文/),
  ).toBeInViewport();
  // 原因は、監査した PR を作ったタスク(見本の postMergeFailed)である。
  await expect(
    dialog.getByRole("button", {
      name: /^原因のタスク: AFK-\d+ カートの合計を、割引のあとの額で出す$/,
    }),
  ).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toHaveValue(
    "割引後の小計が5,000円ちょうどのとき、送料が付く",
  );

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(action).toBeFocused();
});

test("reopening the dialog while an item with an image is being added closes it once the item is added", async ({
  page,
}) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/api\/work-items\/with-images$/, async (route) => {
    await held;
    await route.fulfill({ status: 201, json: { id: "added" } });
  });
  await openScreen(
    page,
    showcasePath("/items/:audit/result"),
    "マージ済みの PR の監査: acme/store-web#105",
  );
  const action = page
    .getByRole("button", { name: "不具合のタスクを足す" })
    .last();
  const dialog = page.getByRole("dialog", { name: "タスクを追加" });
  const images = dialog.getByRole("img", { name: /^画像\d$/ });
  await action.press("Enter");
  await chooseFiles(page, [pngFile("a.png")]);
  await expect(images).toHaveCount(1);
  const sent = page.waitForRequest(/\/api\/work-items\/with-images$/);
  await page.keyboard.press("Control+Enter");
  await sent;
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await action.press("Enter");
  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toBeFocused();
  // 閉じたときに捨てた画像は、戻らない。
  await expect(images).toHaveCount(0);

  release();

  // 開いたままだと、同じタスクをもう1つ足せてしまう。
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/を追加しました/).first()).toBeVisible();
});
