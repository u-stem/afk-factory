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
  const time = section.getByRole("textbox", { name: "時間の上限 分" });
  const budget = section.getByRole("textbox", { name: "金額の上限 $" });
  await expect(time).toHaveValue("");
  await expect(time).toHaveAttribute("placeholder", "60");
  await expect(time).toHaveAccessibleDescription("全体に従います（60分）");
  await expect(budget).toHaveValue("");
  await expect(budget).toHaveAttribute("placeholder", "10.00");
  await expect(budget).toHaveAccessibleDescription("全体に従います（$10.00）");

  await time.fill("30");
  await expect(time).toHaveAccessibleDescription(
    "全体の値（60分）の代わりに使います",
  );

  // 始められない工程の知らせは、出ている間だけ、両方の欄の説明になる。
  const cannotStart = /設計の反証を始められません/;
  await budget.fill("2");
  await expect(time).toHaveAccessibleDescription(cannotStart);
  await expect(budget).toHaveAccessibleDescription(cannotStart);
  await budget.fill("");
  await expect(budget).toHaveAccessibleDescription("全体に従います（$10.00）");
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
  const reloaded = page.getByRole("region", { name: "実行の上限" });
  await expect(
    reloaded.getByRole("textbox", { name: "時間の上限 分" }),
  ).toHaveValue("30");
  await expect(
    reloaded.getByRole("textbox", { name: "金額の上限 $" }),
  ).toHaveValue("");
});
