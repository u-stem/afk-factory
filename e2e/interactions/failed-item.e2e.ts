/**
 * 失敗したタスクの画面が、理由の下に、することを言うことを確かめる。
 *
 * サーバーの状態は変えない。決まりの SSOT は docs/ui/detail.md の「知らせの帯」と「作業ログ」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import { openScreen } from "./screen";

test("a failed item tells what to do under the reason", async ({ page }) => {
  await openScreen(page, showcasePath("/items/:failed/runs"), /./);

  await expect(page.getByRole("note", { name: "進まない理由" })).toHaveText(
    "エージェントが異常終了しました下の出力と Claude のログインを確認してから、やり直してください。",
  );
});

test("the log of a run that has ended does not say that it is still to come", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:failed/log"), /./);

  await expect(
    page.getByRole("main").getByText("作業ログはありません。", { exact: true }),
  ).toBeVisible();
});
