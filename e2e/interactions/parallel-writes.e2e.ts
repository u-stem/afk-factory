/**
 * 「同じリポジトリで書く数」の選択欄で選ぶと、すぐ保存し、読み込み直しても選んだ値が残ることを確かめる。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/settings.md の「「同じリポジトリで書く数」の行」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

// 同じリポジトリで書く数を、サーバーから読む。画面の見た目ではなく、サーバーが持つ値を見る。
async function parallelWritesOf(url: string): Promise<number> {
  const response = await expectStatus(
    apiOf(url).factory.$get(),
    200,
    "GET factory",
  );
  return (await response.json()).settings.parallelWrites;
}

test("choosing the number of writers in one repository saves it at once", async ({
  factory,
  page,
}) => {
  expect(await parallelWritesOf(factory.url)).toBe(1);
  await openScreen(page, `${factory.url}/settings/agent`, "設定");

  const select = page.getByRole("combobox", { name: "同じリポジトリで書く数" });
  await expect(select).toHaveText("1件");
  await select.click();
  await page.getByRole("option", { name: "2件" }).click();

  await expect(select).toHaveText("2件");
  await expect.poll(() => parallelWritesOf(factory.url)).toBe(2);

  await page.reload();
  await expect(
    page.getByRole("combobox", { name: "同じリポジトリで書く数" }),
  ).toHaveText("2件");
});
