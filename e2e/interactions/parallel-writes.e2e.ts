/**
 * 作業の数を決める選択欄で選ぶと、すぐ保存し、読み込み直しても選んだ値が残ることを確かめる。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/settings.md の「「同じリポジトリで書く数」の行」と「「Docker を使う作業の数」の行」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

type Setting = "parallelWrites" | "parallelDockerRuns";

// 作業の数を、サーバーから読む。画面の見た目ではなく、サーバーが持つ値を見る。
async function savedValue(url: string, setting: Setting): Promise<number> {
  const response = await expectStatus(
    apiOf(url).factory.$get(),
    200,
    "GET factory",
  );
  return (await response.json()).settings[setting];
}

const ROWS: readonly (readonly [string, Setting])[] = [
  ["同じリポジトリで書く数", "parallelWrites"],
  ["Docker を使う作業の数", "parallelDockerRuns"],
];

for (const [name, setting] of ROWS) {
  test(`choosing ${setting} saves it at once`, async ({ factory, page }) => {
    expect(await savedValue(factory.url, setting)).toBe(1);
    await openScreen(page, `${factory.url}/settings/work`, "設定");

    const select = page.getByRole("combobox", { name });
    await expect(select).toHaveText("1件");
    await select.click();
    await page.getByRole("option", { name: "2件" }).click();

    await expect(select).toHaveText("2件");
    await expect.poll(() => savedValue(factory.url, setting)).toBe(2);

    await page.reload();
    await expect(page.getByRole("combobox", { name })).toHaveText("2件");
  });
}
