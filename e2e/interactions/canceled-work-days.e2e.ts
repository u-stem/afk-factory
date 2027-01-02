/**
 * 設定の「全般」で、中止した作業を残す期間を短くすると、消える作業のフォルダの数を確かめてから保存することを確かめる。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本は、4日前と10日前に中止した作業のフォルダを、残している形で持つ(`tools/showcase/implementation.ts`)。
 * 決まりの SSOT は docs/ui/settings.md の「「中止した作業を残す期間」の行」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: true });

const ROW = "中止した作業を残す期間";

async function savedDays(url: string): Promise<number> {
  const response = await expectStatus(
    apiOf(url).factory.$get(),
    200,
    "GET factory",
  );
  return (await response.json()).settings.canceledWorkDays;
}

test("a shorter time is saved only after the loss is confirmed", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/general`, "設定");
  const select = page.getByRole("combobox", { name: ROW });
  const dialog = page.getByRole("alertdialog");
  const choose = async (name: string) => {
    await select.click();
    await page.getByRole("option", { name, exact: true }).click();
  };

  // 14日より前に中止したものはないので、確かめずに保存する。
  await choose("14日");
  await expect.poll(() => savedDays(factory.url)).toBe(14);

  // 10日前のものが1件消える。キャンセルすると、値もフォーカスも、選ぶ前に戻る。
  await choose("7日");
  await expect(dialog).toContainText(
    "中止した作業のフォルダを1件削除しますか？",
  );
  await dialog.getByRole("button", { name: "キャンセル" }).press("Enter");
  await expect(dialog).toBeHidden();
  await expect(select).toHaveText("14日");
  await expect(select).toBeFocused();
  expect(await savedDays(factory.url)).toBe(14);

  await choose("3日");
  await expect(dialog).toContainText(
    "中止した作業のフォルダを2件削除しますか？",
  );
  await dialog.getByRole("button", { name: "削除する" }).press("Enter");
  await expect(select).toHaveText("3日");
  await expect.poll(() => savedDays(factory.url)).toBe(3);

  // 次の片付けの回(最長で1日後)を待たずに消す。
  await expect
    .poll(async () => {
      const response = await expectStatus(
        apiOf(factory.url)["data-location"].$get(),
        200,
        "GET data-location",
      );
      return (await response.json()).canceledWorkAt;
    })
    .toEqual([]);

  // 消えるものはもうないので、もっと短くしても、確かめずに保存する。
  await choose("1日");
  await expect.poll(() => savedDays(factory.url)).toBe(1);
});
