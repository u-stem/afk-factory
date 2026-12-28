/**
 * スマホの幅の、タスクの追加と編集の画面から、書いた内容が保存されることを確かめる。
 *
 * タスクをサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/principles.md の「スマホの入力の画面」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { listItems, readItem, registerProduct } from "@e2e/pipeline/support";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

const TITLE = "注文の履歴を、CSV で書き出せるようにする";

async function savedItems(url: string) {
  const items = await Promise.all(
    (await listItems(url)).map(({ id }) => readItem(url, id)),
  );
  return items.map(({ title, kind, description, repository }) => ({
    title,
    kind,
    description,
    repository,
  }));
}

test("items are added one after another, and one is edited", async ({
  factory,
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await registerProduct(factory.url, "ストア", [
    "acme/store-api",
    "acme/store-web",
  ]);
  await openScreen(page, factory.url, "タスク");
  const composer = page.getByRole("dialog", { name: "タスクを追加" });
  const more = page.getByRole("button", { name: "その他の操作" });
  await page.getByRole("button", { name: "タスクを追加" }).press("Enter");

  await test.step("the composer stays open for the next item", async () => {
    await more.press("Enter");
    await page
      .getByRole("menuitemcheckbox", { name: "続けて追加" })
      .press("Enter");
    await composer.getByRole("textbox", { name: "タイトル" }).fill(TITLE);
    await composer
      .getByRole("textbox", { name: "説明" })
      .fill("経理が、手で写しているため。");
    await composer
      .getByRole("button", { name: "リポジトリ: 未定" })
      .press("Enter");
    await page.getByRole("radio", { name: "acme/store-web" }).press("Enter");
    await composer.getByRole("button", { name: "追加", exact: true }).click();

    await expect(
      composer
        .getByRole("status")
        .filter({ hasText: `「${TITLE}」を追加しました` }),
    ).toBeVisible();
    await expect(
      composer.getByRole("textbox", { name: "タイトル" }),
    ).toBeFocused();
    await expect(composer.getByRole("textbox", { name: "説明" })).toHaveValue(
      "",
    );
  });

  await test.step("the switch is a check in the menu, and it can be turned off", async () => {
    await more.press("Enter");
    const keepAdding = page.getByRole("menuitemcheckbox", {
      name: "続けて追加",
    });
    await expect(keepAdding).toBeChecked();
    await keepAdding.press("Enter");
    await composer.getByRole("textbox", { name: "タイトル" }).fill("二つ目");
    await composer.getByRole("button", { name: "追加", exact: true }).click();
    await expect(composer).toBeHidden();
  });

  await test.step("an item is edited in the same form", async () => {
    await page.getByRole("link", { name: TITLE }).press("Enter");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
    await more.press("Enter");
    await page.getByRole("menuitem", { name: "編集" }).press("Enter");
    const editor = page.getByRole("dialog", { name: "タスクを編集" });
    await editor.getByRole("button", { name: "種別: 機能" }).press("Enter");
    await page.getByRole("radio", { name: "改善" }).press("Enter");
    await editor.getByRole("button", { name: "保存", exact: true }).click();
    await expect(editor).toBeHidden();
  });

  expect(await savedItems(factory.url)).toEqual([
    {
      title: TITLE,
      kind: "chore",
      description: "経理が、手で写しているため。",
      repository: "acme/store-web",
    },
    { title: "二つ目", kind: "feature", description: "", repository: null },
  ]);
});
