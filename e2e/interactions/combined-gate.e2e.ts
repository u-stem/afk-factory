/**
 * 要件と設計の門をまとめた確認を確かめる。
 *
 * 要件と設計の両方を出して、承認のボタンが1つであることと、要件からやり直すダイアログの説明を確かめる。
 * サーバーの状態は変えないので、承認のボタンは押さない。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import { openScreen } from "./screen";

test("the combined gate shows both documents with one approval, and the redo says that it writes both", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:combined-gate/runs"),
    "在庫が少なくなった商品を、店の人にメールで知らせる",
  );
  const section = page.getByRole("region", { name: "要件と設計の確認" });
  await expect(
    section.getByRole("heading", { level: 3, name: "要件", exact: true }),
  ).toBeVisible();
  await expect(
    section.getByRole("heading", { level: 3, name: "設計", exact: true }),
  ).toBeVisible();
  await expect(
    section.getByRole("button", { name: "この設計で進める" }),
  ).toHaveCount(1);
  await expect(section).toContainText("要件と設計の両方を承認します");

  const redo = section.getByRole("button", { name: "要件からやり直す" });
  await redo.press("Enter");
  const dialog = page.getByRole("dialog", { name: "要件をやり直す" });
  await expect(dialog).toContainText("まとめて確かめます");

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
