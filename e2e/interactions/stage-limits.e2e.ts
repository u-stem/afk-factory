/**
 * 設定の「工程ごとの上限」の行で、断られた値は前の値を残して理由が出て、変えた工程は見分けられ、既定に戻せることを確かめる。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 最近の実績の、記録がないときと読めないときの文も、ここで確かめる。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/settings.md の「「工程ごとの上限」の行」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

test("a stage limit keeps the old value when refused, marks a change and goes back to the default", async ({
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
    return [settings.designTimeMinutes, settings.designBudgetUsd];
  };
  await openScreen(page, `${factory.url}/settings/agent`, "設定");

  const time = page.getByRole("textbox", { name: "設計 時間 分", exact: true });
  const budget = page.getByRole("textbox", {
    name: "設計 金額 $",
    exact: true,
  });
  const form = page.locator("form").filter({ has: time });
  const save = form.getByRole("button", { name: "保存" });
  const restore = form.getByRole("button", { name: "既定に戻す" });
  await expect(time).toHaveValue("15");
  await expect(restore).toHaveCount(0);

  // 断られると、どの欄か、範囲と理由が、欄の説明になる。前の値は変わらない。
  await time.fill("0");
  await save.click();
  await expect(time).toHaveAccessibleDescription(
    "設計の時間は 1 から 480 の整数で入れてください。480分は1回の実行の上限の最大です。0 にして工程を切ることはできません。",
  );
  await expect(time).toBeFocused();
  expect(await saved()).toEqual([15, 5]);

  // 保存すると、既定から変えた印と「既定に戻す」が出る。
  await time.fill("25");
  await budget.fill("8");
  await budget.press("Enter");
  await expect.poll(saved).toEqual([25, 8]);
  await expect(time).toHaveAccessibleDescription(
    "既定から変更（既定は15分、5米ドル）",
  );
  await page.reload();
  await expect(time).toHaveValue("25");
  await expect(restore).toBeVisible();

  // 「既定に戻す」は欄だけを変え、「保存」で確定する。ボタンが消えても、フォーカスは同じ行の欄にある。
  await restore.click();
  await expect(time).toHaveValue("15");
  await expect(budget).toHaveValue("5");
  await expect(restore).toBeDisabled();
  expect(await saved()).toEqual([25, 8]);
  await save.click();
  await expect.poll(saved).toEqual([15, 5]);
  await expect(restore).toHaveCount(0);
  await expect(time).toBeFocused();
});

test("a limit of one run that is too small for a stage is told before it is saved", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/agent`, "設定");

  const budget = page.getByRole("textbox", {
    name: "1回の実行の上限 金額 $",
    exact: true,
  });
  await budget.fill("2");

  const said =
    "1回の実行の上限が2米ドルでは、設計の反証を始められません。反論への答えと後の工程の分を残すため、3.5米ドル以上が要ります。";
  // 「1回の実行の上限」の行と、その工程の行の、両方に出る。
  await expect(page.getByText(said)).toHaveCount(2);
});

test("each stage without a record says so", async ({ factory, page }) => {
  await openScreen(page, `${factory.url}/settings/agent`, "設定");

  await expect(page.getByText("この工程の記録はまだありません。")).toHaveCount(
    9,
  );
});

test("a stage limit can be saved while the usage cannot be read", async ({
  factory,
  page,
}) => {
  await page.route("**/api/stage-usage", (route) =>
    route.fulfill({ status: 500 }),
  );
  await openScreen(page, `${factory.url}/settings/agent`, "設定");
  await expect(
    page.getByText("実績を読めませんでした。上限は変えられます。"),
  ).toHaveCount(9);

  const time = page.getByRole("textbox", { name: "設計 時間 分", exact: true });
  await time.fill("20");
  await time.press("Enter");

  await expect(
    page.getByText("既定から変更（既定は15分、5米ドル）"),
  ).toBeVisible();
});
