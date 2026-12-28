/**
 * 詳細の「…」のメニューから監査を頼み、同じ場所から、足した監査を開けることを確かめる。
 *
 * 監査は右の欄に出ないので、頼んだ結果はトーストで、開く入口はメニューの名前の入れ替わりで伝わる。
 * タスクを足すので、共有のサーバーは使わず、テストごとに自分のサーバーを起こす(docs/development/e2e.md)。
 * 決まりの SSOT は docs/ui/detail.md の「状態の操作」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: true });

const TITLE = "検索の候補を、入力の途中から出す";

test("the menu asks for an audit, then opens the audit from the same place", async ({
  factory,
  page,
}) => {
  const path = factory.paths.find(
    ({ template }) => template === "/items/:auditable",
  )?.path;
  if (path === undefined) throw new Error("No showcase path: auditable");
  await openScreen(page, new URL(path, factory.url).href, TITLE);
  const menu = page.getByRole("button", { name: "その他の操作" });
  await menu.click();
  await page.getByRole("menuitem", { name: "監査する" }).click();
  await expect(page.getByText("監査を追加しました")).toBeVisible();

  await menu.click();
  await page.getByRole("menuitem", { name: "監査を開く" }).click();

  await expect(
    page.getByRole("heading", { level: 1, name: /^マージ済みの PR の監査/ }),
  ).toBeVisible();
  // 足したばかりの監査は、結果がまだないので、状況のタブを開く。監査は、説明のタブを持たない。
  await expect(page).toHaveURL(/\/runs$/);
  // 監査の見出しの上から、元のタスクへ戻れる。画面に出すのは番号だけで、監査の番号の前に置く。
  const origin = page.getByRole("link", {
    name: new RegExp(`^元のタスク AFK-\\d+ ${TITLE}$`),
  });
  await expect(origin).toHaveText(/^AFK-\d+$/);
  await expect(origin.locator("..")).toHaveText(/^AFK-\d+AFK-\d+$/);
  await origin.click();
  await expect(
    page.getByRole("heading", { level: 1, name: TITLE }),
  ).toBeVisible();
});
