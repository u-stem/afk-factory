/**
 * 画面からの書き込みのうち、着手の要らないものを、1本で通す。
 *
 * プロダクトを足してリポジトリを登録し、追加のダイアログからタスクを足し、編集の下書きを残してから保存する。
 * 画面に出るものと、書かれたサーバーの状態を、流れごとに確かめる。
 * 状態を変えるので、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。着手はしない。
 */

import { listItems, readItem } from "@e2e/pipeline/support";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { expect, flowTest } from "./fixtures";

const test = flowTest({ showcase: false });
test.describe.configure({ timeout: 120_000 });

const PRODUCT = "ストア";
const REPOSITORIES = ["acme/store-web", "acme/store-admin"] as const;
const TITLE = "返品の一覧を、新しい順に並べる";
const EDITED_TITLE = "返品の一覧を、日付の新しい順に並べる";
const DESCRIPTION = "返品の日が新しいものを、上にする。";

test("a product, a work item and an edit are written from the screen", async ({
  factory,
  page,
}) => {
  const api = apiOf(factory.url);
  let productId = "";

  await test.step("add a product and register its repositories", async () => {
    await page.goto(factory.url);
    await page.getByRole("button", { name: "プロダクトを追加" }).click();
    const dialog = page.getByRole("dialog", { name: "プロダクトを追加" });
    await dialog.getByRole("textbox", { name: "名前" }).fill(PRODUCT);
    await dialog.getByRole("button", { name: "追加", exact: true }).click();

    await expect(
      page.getByRole("heading", { level: 1, name: `${PRODUCT}の設定` }),
    ).toBeVisible();
    const picker = page.getByRole("combobox", {
      name: "リポジトリ",
      exact: true,
    });
    const section = page.getByRole("region", {
      name: "リポジトリ",
      exact: true,
    });
    for (const fullName of REPOSITORIES) {
      await picker.fill(fullName);
      await page.getByRole("option", { name: fullName }).click();
      await expect(
        section.getByRole("group", { name: fullName }),
      ).toBeVisible();
    }

    const listed = await expectStatus(api.products.$get(), 200, "GET products");
    const [product] = (await listed.json()).items;
    productId = product?.id ?? "";
    expect(product?.repositories.toSorted()).toEqual(
      [...REPOSITORIES].toSorted(),
    );
  });

  await test.step("add a work item from the dialog, and it is listed among the queued ones", async () => {
    await page.goto(factory.url);
    await page.getByRole("button", { name: "タスクを追加" }).click();
    const dialog = page.getByRole("dialog", { name: "タスクを追加" });
    await dialog.getByRole("textbox", { name: "タイトル" }).fill(TITLE);
    await dialog.getByRole("button", { name: /^プロダクト/ }).click();
    await page.getByRole("menuitemradio", { name: PRODUCT }).click();
    await dialog.getByRole("button", { name: /^リポジトリ/ }).click();
    await page.getByRole("menuitemradio", { name: "acme/store-admin" }).click();
    await dialog.getByRole("button", { name: /^種別/ }).click();
    await page.getByRole("menuitemradio", { name: "不具合" }).click();
    await dialog.getByRole("textbox", { name: "説明" }).fill(DESCRIPTION);
    await dialog.getByRole("button", { name: "追加", exact: true }).click();
    await expect(dialog).toBeHidden();

    // 着手していないタスクは、一覧の着手待ちに並ぶ。
    await expect(
      page
        .getByRole("region", { name: /^着手待ち/ })
        .getByRole("link", { name: TITLE }),
    ).toBeVisible();

    const [item] = await listItems(factory.url);
    expect(await readItem(factory.url, item?.id ?? "")).toMatchObject({
      title: TITLE,
      description: DESCRIPTION,
      kind: "bug",
      status: "todo",
      productId,
      repository: "acme/store-admin",
    });
  });

  await test.step("an edit stays as a draft after closing and reloading, and then is saved", async () => {
    await page.getByRole("link", { name: TITLE }).click();
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText(TITLE);
    const edit = page.getByRole("button", { name: "編集" });
    const dialog = page.getByRole("dialog", { name: "タスクを編集" });
    const title = dialog.getByRole("textbox", { name: "タイトル" });

    await edit.click();
    await title.fill(EDITED_TITLE);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    // 再読み込みを挟み、下書きがメモリではなく、localStorage から戻ることを確かめる。
    await page.reload();
    await expect(heading).toHaveText(TITLE);
    await edit.click();
    await expect(title).toHaveValue(EDITED_TITLE);

    await dialog.getByRole("button", { name: "保存" }).click();
    await expect(dialog).toBeHidden();
    await expect(heading).toHaveText(EDITED_TITLE);

    const [item] = await listItems(factory.url);
    expect((await readItem(factory.url, item?.id ?? "")).title).toBe(
      EDITED_TITLE,
    );
  });
});
