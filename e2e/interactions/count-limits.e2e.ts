/**
 * 設定の、回数と件数の上限の行で、断られた値は前の値を残して理由が出て、変えた行は見分けられ、既定に戻せることを確かめる。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/settings.md の「回数と件数の上限の行」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

test("the limit of the MCP entry keeps the old value when refused, marks a change and goes back to the default", async ({
  factory,
  page,
}) => {
  const saved = async () => {
    const response = await expectStatus(
      apiOf(factory.url).factory.$get(),
      200,
      "GET factory",
    );
    const { settings } = await response.json();
    return settings.mcpOpenItemLimit;
  };
  await openScreen(page, `${factory.url}/settings/limits`, "設定");

  const limit = page.getByRole("textbox", {
    name: "MCP から追加できる数 件",
    exact: true,
  });
  const form = page.locator("form").filter({ has: limit });
  const restore = form.getByRole("button", { name: "既定に戻す" });
  await expect(limit).toHaveValue("20");
  await expect(restore).toHaveCount(0);

  // 断られると、範囲が欄の説明になる。前の値は変わらない。
  await limit.fill("101");
  await limit.press("Enter");
  await expect(limit).toHaveAccessibleDescription(
    "1 から 100 の整数で入れてください。",
  );
  await expect(limit).toBeFocused();
  expect(await saved()).toBe(20);

  // 保存すると、既定から変えた印と「既定に戻す」が出る。
  await limit.fill("40");
  await limit.press("Enter");
  await expect.poll(saved).toBe(40);
  await expect(limit).toHaveAccessibleDescription("既定から変更（既定は20件）");

  // キーボードだけで、既定に戻して保存できる。
  await restore.press("Enter");
  await expect(limit).toHaveValue("20");
  expect(await saved()).toBe(40);
  await form.getByRole("button", { name: "保存" }).press("Enter");
  await expect.poll(saved).toBe(20);
  await expect(restore).toHaveCount(0);
});

test("the rows of the review follow its switch, while its limits stay", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/review`, "設定");
  const posting = page.getByRole("switch", { name: "レビューの投稿" });
  await expect(posting).toHaveCount(0);

  await page.getByRole("switch", { name: "PR のレビュー" }).click();
  await expect(posting).toBeVisible();
  await page.getByRole("switch", { name: "PR のレビュー" }).click();
  await expect(posting).toHaveCount(0);

  await openScreen(page, `${factory.url}/settings/limits`, "設定");
  await expect(
    page.getByRole("textbox", {
      name: "指摘の自動修正を続ける回数 回",
      exact: true,
    }),
  ).toHaveValue("3");
});
