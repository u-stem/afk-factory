/**
 * 離席の幕が、Esc と読み込み直しでは消えず、戻ると、離席が入れた自動進行を切に戻すことを確かめる。
 *
 * 状態をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/away.md と、docs/factory/away.md にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

const test = pipelineTest({ showcase: false });

// 自動進行が入っているかを、サーバーから読む。画面の見た目ではなく、サーバーが持つ値を見る。
async function autoRunOf(url: string): Promise<boolean> {
  const response = await expectStatus(
    apiOf(url).factory.$get(),
    200,
    "GET factory",
  );
  return (await response.json()).settings.autoRun;
}

test("the veil of an away stays through Esc and a reload, and returning turns auto-run off again", async ({
  factory,
  page,
}) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  const veil = page.getByRole("alertdialog", { name: "離席中" });

  await page.goto(factory.url);
  expect(await autoRunOf(factory.url)).toBe(false);

  // 離席を始めると、切れていた自動進行も入り、幕が出る。
  await page.getByRole("button", { name: "離席する" }).click();
  await expect(veil).toBeVisible();
  await expect(
    veil.getByText("自動進行を入れました。戻ると切になります。"),
  ).toBeVisible();
  expect(await autoRunOf(factory.url)).toBe(true);

  // Esc では閉じない。
  await page.keyboard.press("Escape");
  await expect(veil).toBeVisible();

  // 読み込み直しても、離席はサーバーが持つので、幕が出る。
  await page.reload();
  await expect(veil).toBeVisible();

  // 戻ると、幕が消え、離席が入れた自動進行が切に戻る。
  await veil.getByRole("button", { name: "離席から戻る" }).click();
  await expect(veil).toHaveCount(0);
  expect(await autoRunOf(factory.url)).toBe(false);

  expect(problems).toEqual([]);
});
