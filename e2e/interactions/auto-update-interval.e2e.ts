/**
 * 「更新の間隔」の選択欄が、「自動で更新する」が切の間は選べず、入れると選べて、読み込み直しても選んだ値が残ることを確かめる。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 着手しないまま起こすので、自動の更新を入れても、更新は始まらない。サーバーが動かすのは、偽の afkctl だけである。
 * 決まりの SSOT は docs/ui/settings.md の「「更新の間隔」の行」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

// 更新の間隔を、サーバーから読む。画面の見た目ではなく、サーバーが持つ値を見る。
async function intervalOf(url: string): Promise<number> {
  const response = await expectStatus(
    apiOf(url).factory.$get(),
    200,
    "GET factory",
  );
  return (await response.json()).settings.autoUpdateIntervalHours;
}

test("the update interval can be chosen only while the automatic update is on, and stays chosen", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings`, "設定");
  const select = page.getByRole("combobox", { name: "更新の間隔" });
  const autoUpdate = page.getByRole("switch", { name: "自動で更新する" });
  const options = page.getByRole("option");
  const reason = page.getByText("「自動で更新する」を有効にすると選べます。");

  // 切の間は、値を見せたまま、フォーカスは受けるが、開かず、文字のキーでも替わらない。
  await expect(select).toHaveText("3時間");
  await expect(select).toHaveAttribute("aria-disabled", "true");
  await expect(reason).toBeVisible();
  await select.focus();
  await expect(select).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("6");
  await expect(options).toHaveCount(0);
  await expect(select).toHaveText("3時間");
  expect(await intervalOf(factory.url)).toBe(3);

  // 入れると、押した直後から選べる。
  await autoUpdate.click();
  await expect(select).not.toHaveAttribute("aria-disabled", "true");
  await expect(reason).toHaveCount(0);
  await select.click();
  await expect(options).toHaveText([
    "空けない",
    "1時間",
    "3時間",
    "6時間",
    "12時間",
    "24時間",
  ]);
  await page.getByRole("option", { name: "6時間" }).click();
  await expect(select).toHaveText("6時間");
  await expect.poll(() => intervalOf(factory.url)).toBe(6);

  await page.reload();
  await expect(select).toHaveText("6時間");

  // 切に戻しても、選んだ値は残る。
  await autoUpdate.click();
  await expect(select).toHaveAttribute("aria-disabled", "true");
  await expect(select).toHaveText("6時間");
});
