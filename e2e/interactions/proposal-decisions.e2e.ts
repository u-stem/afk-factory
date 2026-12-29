/**
 * 提案と、監査が見つけた不具合の詳細で、タスクにするか見送るかを決める動きを確かめる。
 *
 * 決めると一覧へ戻り、次の案へフォーカスが移ることと、トーストから取り消せることと、作ったタスクを開けることを確かめる。
 * 案の扱いをサーバーに書くので、共有のサーバーは使わず、テストごとに自分のサーバーを起こす(docs/development/e2e.md)。
 * 案の番号と、置く区切りは、見本が決める(`tools/showcase/audit-fixtures.ts`)。
 * 決まりの SSOT は docs/ui/proposals.md にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { patchSettings } from "@e2e/pipeline/support";
import type { Page } from "@playwright/test";
import { stableId } from "@tools/showcase/context";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: true });

const REPEATED = "頼まれていない整形を、差分から外させる";
const REPEATED_FIRST = "PR の本文に、変更の理由を書かせる";
const DISMISSED = "登録の前の確かめで、受け入れ条件を聞き返させる";
const AGAIN = "検証の失敗を、入力待ちの前に直させる";

const DEFECT = "支払い方法を変えた直後に注文すると、前の支払い方法で請求される";

const row = (page: Page, name: string) => page.getByRole("link", { name });
const list = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "提案", exact: true });

// 一覧から、案の詳細を開く。
async function openFromList(
  page: Page,
  url: string,
  name: string,
): Promise<void> {
  await openScreen(page, `${url}/proposals`, "提案");
  await row(page, name).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeFocused();
}

test("letting go of a proposal goes back to the next one, and can be undone", async ({
  factory,
  page,
}) => {
  await openFromList(page, factory.url, REPEATED_FIRST);

  await page.getByRole("button", { name: "見送る" }).press("Enter");
  await expect(list(page)).toBeVisible();
  await expect(row(page, REPEATED)).toBeFocused();
  await expect(row(page, REPEATED_FIRST)).toBeHidden();

  await expect(page.getByText("提案 #3 を見送りました")).toBeVisible();
  await page.getByRole("button", { name: "元に戻す" }).press("Enter");

  await expect(row(page, REPEATED_FIRST)).toBeFocused();
});

test("a proposal that came again after its fix becomes a new task at once when the settings name a place for it", async ({
  factory,
  page,
}) => {
  await patchSettings(factory.url, {
    auditItemDestination: {
      productId: stableId("product", "store"),
      repository: "acme/store-web",
    },
  });
  await openFromList(page, factory.url, AGAIN);

  await page.getByRole("button", { name: "タスクにする" }).press("Enter");
  await expect(list(page)).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^タスクにした 2/ }),
  ).toBeVisible();

  await expect(page.getByText(/^提案 #5 を AFK-\d+ にしました$/)).toBeVisible();
  await page.getByRole("button", { name: "開く" }).press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: AGAIN }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/items\//);
});

test("a proposal opens the add dialog when no place is named, and goes back to the list after the add", async ({
  factory,
  page,
}) => {
  await openFromList(page, factory.url, REPEATED);

  await page.getByRole("button", { name: "タスクにする" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "タスクを追加" });
  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toHaveValue(
    REPEATED,
  );
  await dialog.getByRole("button", { name: "追加", exact: true }).click();

  await expect(dialog).toBeHidden();
  await expect(list(page)).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^タスクにした 2/ }),
  ).toBeVisible();
  await expect(row(page, REPEATED)).toBeHidden();
});

test("closing the add dialog without an add stays on the page, on the button", async ({
  factory,
  page,
}) => {
  await openFromList(page, factory.url, REPEATED);
  const make = page.getByRole("button", { name: "タスクにする" });

  await make.press("Enter");
  const dialog = page.getByRole("dialog", { name: "タスクを追加" });
  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toBeFocused();
  await page.keyboard.press("Escape");

  await expect(dialog).toBeHidden();
  await expect(make).toBeFocused();
});

test("a proposal opened directly goes to the list, and one that was let go comes back to it", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/proposals/4`, DISMISSED);

  await page.getByRole("button", { name: "一覧に戻す" }).press("Enter");

  await expect(list(page)).toBeFocused();
  await expect(page.getByText("提案 #4 を一覧に戻しました")).toBeVisible();
  await expect(page.getByRole("button", { name: /^見送った 2/ })).toBeVisible();
});

test("a decision that the server refuses stays on the page and says so", async ({
  factory,
  page,
}) => {
  await openFromList(page, factory.url, REPEATED);
  await page.route("**/api/audit-proposals/2", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 500 })
      : route.fallback(),
  );
  const dismiss = page.getByRole("button", { name: "見送る" });

  await dismiss.press("Enter");

  await expect(
    page.getByText("提案を変えられませんでした。もう一度試してください。"),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/proposals\/2$/);
  await expect(dismiss).toBeFocused();
});

test("a defect becomes a task at once, without a place named in the settings", async ({
  factory,
  page,
}) => {
  await openFromList(page, factory.url, DEFECT);

  await page.getByRole("button", { name: "タスクにする" }).press("Enter");
  await expect(list(page)).toBeVisible();
  await expect(row(page, DEFECT)).toBeHidden();

  await expect(
    page.getByText(/^不具合 #3 を AFK-\d+ にしました$/),
  ).toBeVisible();
  await page.getByRole("button", { name: "開く" }).press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: DEFECT }),
  ).toBeVisible();
  await expect(
    page.getByText("はじめに、今のコードでも起きるかを確かめてください。"),
  ).toBeVisible();
});

test("letting go of a defect can be undone", async ({ factory, page }) => {
  await openFromList(page, factory.url, DEFECT);

  await page.getByRole("button", { name: "見送る" }).press("Enter");
  await expect(page.getByText("不具合 #3 を見送りました")).toBeVisible();
  await expect(row(page, DEFECT)).toBeHidden();
  await page.getByRole("button", { name: "元に戻す" }).press("Enter");

  await expect(row(page, DEFECT)).toBeFocused();
});
