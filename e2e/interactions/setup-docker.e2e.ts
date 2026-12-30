/**
 * 初期設定のタスクの追加で「Docker を使う」を選ぶと、選んだことが、保存したタスクに残ることを確かめる。
 *
 * タスクをサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/item-form.md にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { listItems, readItem, registerProduct } from "@e2e/pipeline/support";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

// 設定のファイルを持たないリポジトリ(tools/fakes/origins.ts)。種別は、初期設定になる。
const REPOSITORY = "acme/store-docs";
// 設定のファイルは、着手の確かめ(15秒の間隔)が読む。
const CONFIG_READ_MS = 60_000;

async function readConfigs(url: string) {
  const response = await expectStatus(
    apiOf(url)["repository-setups"].$get(),
    200,
    "GET repository-setups",
  );
  return (await response.json()).items.map(({ config }) => config);
}

test("a setup item keeps the choice of Docker", async ({ factory, page }) => {
  test.setTimeout(CONFIG_READ_MS * 2);
  await registerProduct(factory.url, "ストア", [REPOSITORY]);
  await expect
    .poll(() => readConfigs(factory.url), { timeout: CONFIG_READ_MS })
    .toEqual(["missing"]);
  await openScreen(page, factory.url, "タスク");
  await page.getByRole("button", { name: "タスクを追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "タスクを追加" });
  const chip = dialog.getByRole("button", { name: /^Docker を使う/ });
  await expect(chip).toHaveText("Docker");

  await chip.press("Enter");
  const box = page.getByRole("menuitemcheckbox", { name: "Docker を使う" });
  await box.press("Space");
  await page.keyboard.press("Escape");
  await expect(chip).toHaveText("Docker を使う");
  await page.keyboard.press("Control+Enter");
  await expect(dialog).toBeHidden();

  const [added] = await listItems(factory.url);
  const saved = await readItem(factory.url, added?.id ?? "");
  expect([saved.kind, saved.docker]).toEqual(["setup", true]);
});
