/**
 * プロダクトの設定の画面の「実行の上限」で、時間だけを上書きして保存すると、金額は全体に従うまま残ることを確かめる。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/products.md の「実行の上限」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

test("overriding only the time limit of a product keeps the budget following the factory", async ({
  factory,
  page,
}) => {
  const api = apiOf(factory.url);
  const created = await expectStatus(
    api.products.$post({ json: { name: "ブログ" } }),
    201,
    "POST products",
  );
  const { id } = await created.json();
  await openScreen(page, `${factory.url}/products/${id}/settings`, /ブログ/);

  const section = page.getByRole("region", { name: "実行の上限" });
  const time = section.getByRole("radiogroup", { name: "時間の上限" });
  const budget = section.getByRole("radiogroup", { name: "金額の上限" });
  await expect(
    time.getByRole("radio", { name: "全体に従う（60分）" }),
  ).toBeChecked();
  await expect(
    budget.getByRole("radio", { name: "全体に従う（$10.00）" }),
  ).toBeChecked();

  await time.getByRole("radio", { name: "上書きする" }).click();
  await section.getByRole("textbox", { name: "時間の上限 分" }).fill("30");
  await section.getByRole("button", { name: "保存" }).click();

  await expect
    .poll(async () => {
      const response = await expectStatus(
        api.products[":id"].$get({ param: { id } }),
        200,
        "GET product",
      );
      const { runLimits } = await response.json();
      return [runLimits.timeLimitMinutes, runLimits.budgetUsd];
    })
    .toEqual([30, null]);

  await page.reload();
  await expect(
    page
      .getByRole("radiogroup", { name: "時間の上限" })
      .getByRole("radio", { name: "上書きする" }),
  ).toBeChecked();
  await expect(
    page
      .getByRole("radiogroup", { name: "金額の上限" })
      .getByRole("radio", { name: "全体に従う（$10.00）" }),
  ).toBeChecked();
});
