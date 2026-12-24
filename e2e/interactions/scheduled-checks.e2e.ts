/**
 * プロダクトの設定の画面の「定期の確認」で、流し方を決めることと、変わったコマンドを認め直すことを確かめる。
 *
 * 設定のファイルの登録と、流し方の行は、見本が持つ(`tools/fakes/origins.ts`、`tools/showcase/products.ts`)。
 * 設定をサーバーに書くので、共有のサーバーは使わず、テストごとに自分のサーバーを起こす(docs/development/e2e.md)。
 * 決まりの SSOT は docs/ui/products.md の「定期の確認」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import type { Page } from "@playwright/test";
import { stableId } from "@tools/showcase/context";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: true });

// 行は、開いた後の読み直しが終わると出る。
async function openRow(page: Page, url: string, name: string) {
  const id = stableId("product", "store");
  await openScreen(page, `${url}/products/${id}/settings`, /ストア/);
  return page
    .getByRole("region", { name: "定期の確認" })
    .getByRole("group", { name: `${name}（acme/store-web）`, exact: true });
}

test("deciding how a check runs saves the schedule and approves the command", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "リンク切れ");
  await expect(row).toHaveAccessibleDescription("まだ設定していません");

  await row.getByRole("button", { name: "流し方を設定" }).click();
  const dialog = page.getByRole("dialog", { name: "定期の確認の設定" });
  // コマンドは見えるが、書き換える欄はない。
  await expect(dialog.getByText("bun run check:links")).toBeVisible();
  await expect(
    dialog.getByRole("textbox", { name: /コマンド|頼み/ }),
  ).toHaveCount(0);
  const enabled = dialog.getByRole("switch", { name: "流す" });
  const login = dialog.getByRole("switch", { name: "gh のログインを渡す" });
  await expect(enabled).not.toBeChecked();
  await expect(login).not.toBeChecked();

  await enabled.click();
  await dialog.getByRole("combobox", { name: "間隔" }).click();
  await page.getByRole("option", { name: "毎月" }).click();
  await dialog.getByRole("combobox", { name: "日", exact: true }).click();
  await page.getByRole("option", { name: "31日" }).click();
  await dialog.getByLabel("時刻").fill("07:30");
  await dialog.getByRole("button", { name: "保存" }).click();

  await expect(dialog).toBeHidden();
  await expect(row).toHaveAccessibleDescription("入（毎月31日 7:30）");
  await page.reload();
  await expect(row).toHaveAccessibleDescription("入（毎月31日 7:30）");
});

test("a command that changed waits until the user approves the new one", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "決済の API との契約");
  await expect(
    row.getByText("bun run contract --provider payments", { exact: true }),
  ).toBeVisible();
  await expect(
    row.getByText("bun run contract --provider payments --strict"),
  ).toBeVisible();

  await row.getByRole("button", { name: "新しいコマンドを認める" }).click();

  await expect(row).toHaveAccessibleDescription(
    "入（毎月31日 7:30）、gh のログインを渡します",
  );
  await expect(
    row.getByText("bun run contract --provider payments", { exact: true }),
  ).toBeHidden();
});
