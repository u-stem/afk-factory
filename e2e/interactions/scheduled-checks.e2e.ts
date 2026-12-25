/**
 * プロダクトの設定の画面の「定期の確認」で、流し方を決めること、すぐに流すこと、変わったコマンドを認め直すことを確かめる。
 *
 * 保存を断られたとき、行が消えたとき、読み直しの途中でリポジトリが増えたときの動きも確かめる。
 * トーストが、長い名前でも、起きたことを隠さずに伝えることも確かめる。
 * 設定のファイルの登録と、流し方の行は、見本が持つ(`tools/fakes/origins.ts`、`tools/showcase/products.ts`)。
 * 設定をサーバーに書くので、共有のサーバーは使わず、テストごとに自分のサーバーを起こす(docs/development/e2e.md)。
 * 決まりの SSOT は docs/ui/products.md の「定期の確認」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { listItems } from "@e2e/pipeline/support";
import type { Locator, Page } from "@playwright/test";
import { stableId } from "@tools/showcase/context";

import type {
  ProductDetail,
  ScheduledCheckRow,
} from "@/client/features/products/api/products-api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: true });

const PRODUCT_ID = stableId("product", "store");
const ADDED_ID = "0192ce07-0000-7000-8000-0000000000aa";
const CHECKS_API = `/api/products/${PRODUCT_ID}/scheduled-checks`;
// 設定のファイルの読み直しは、リポジトリごとの取り込みを待つので、遅い環境では、アサーションの既定の5秒を超える。
const CONFIG_READ_MS = 60_000;

// 開いたときと、保存したときに読み直す。
test.describe.configure({ timeout: CONFIG_READ_MS * 2 });

// 行の登録は、開いた後の読み直しが終わると出る。
async function openRow(page: Page, url: string, name: string) {
  const refreshed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `${CHECKS_API}/refresh`,
    { timeout: CONFIG_READ_MS },
  );
  await openScreen(page, `${url}/products/${PRODUCT_ID}/settings`, /ストア/);
  await refreshed;
  return page
    .getByRole("region", { name: "定期の確認" })
    .getByRole("group", { name: `${name}（acme/store-web）`, exact: true });
}

// 前に流した結果の行。頼みの文にも「、」が入るので、日時の形で絞る。
function lastResult(row: Locator): Locator {
  return row.getByRole("definition").filter({ hasText: /\d+月\d+日 .+、/ });
}

// トーストの中で、箱からはみ出して見えない部分のある文字。toBeVisible は、箱に隠れた文字も見えると数えるため。
// 読み上げだけの文と、幅を測るための写しは除く。
function cutTexts(toast: Locator): Promise<string[]> {
  return toast.evaluate((root) => {
    const cut: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement?.closest(".sr-only, .invisible")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const text = range.getBoundingClientRect();
      for (
        let box = node.parentElement;
        box !== null && box !== root;
        box = box.parentElement
      ) {
        if (getComputedStyle(box).overflow !== "hidden") continue;
        const { right, bottom } = box.getBoundingClientRect();
        // 行の高さより字の箱が高い分は、数えない。
        if (text.right > right + 1 || text.bottom > bottom + 4) {
          cut.push(node.textContent ?? "");
          break;
        }
      }
    }
    return cut;
  });
}

function toastWith(page: Page, text: string): Locator {
  return page
    .getByRole("region", { name: "通知" })
    .getByRole("listitem")
    .filter({ hasText: text });
}

test("deciding how a check runs saves the schedule and approves the command", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "リンク切れ");
  await expect(row).toHaveAccessibleDescription("まだ設定していません");

  await row.getByRole("button", { name: "流し方を設定" }).click();
  const dialog = page.getByRole("dialog", { name: "定期の確認の設定" });
  // コマンドは見えるが、書き換える欄はない。
  await expect(dialog.getByText("bun run check:links")).toBeVisible();
  await expect(
    dialog.getByRole("textbox", { name: /コマンド|頼み/ }),
  ).toHaveCount(0);
  const enabled = dialog.getByRole("switch", { name: "流す" });
  const login = dialog.getByRole("switch", { name: "gh のログインを渡す" });
  await expect(enabled).not.toBeChecked();
  await expect(login).not.toBeChecked();

  await enabled.click();
  await dialog.getByRole("combobox", { name: "間隔" }).click();
  await page.getByRole("option", { name: "毎月" }).click();
  await dialog.getByRole("combobox", { name: "日", exact: true }).click();
  await page.getByRole("option", { name: "31日" }).click();
  await dialog.getByLabel("時刻").fill("07:30");
  await dialog.getByRole("button", { name: "保存" }).click();

  await expect(dialog).toBeHidden({ timeout: CONFIG_READ_MS });
  await expect(row).toHaveAccessibleDescription("入（毎月31日 7:30）");
  await page.reload();
  await expect(row).toHaveAccessibleDescription("入（毎月31日 7:30）");
});

test("running a check at once shows its result and adds no work item", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "行末の空白");
  const last = lastResult(row);
  await expect(last).toContainText("作業項目を足した");
  const before = await listItems(factory.url);

  await row.getByRole("button", { name: "すぐに流す" }).press("Enter");

  await expect(last).toContainText("問題なし", { timeout: CONFIG_READ_MS });
  await expect(row.getByRole("button", { name: "すぐに流す" })).toBeVisible();
  expect(await listItems(factory.url)).toHaveLength(before.length);
});

test("a check whose item is not finished tells why it does not run at once", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "依存の脆弱性");
  const last = lastResult(row);
  await expect(last).toContainText("作業項目を足した");
  const before = await listItems(factory.url);

  await row.getByRole("button", { name: "すぐに流す" }).press("Enter");

  await expect(
    toastWith(page, "前に足した作業項目が終わっていないので、流せません。"),
  ).toBeVisible();
  await expect(last).toContainText("作業項目を足した");
  expect(await listItems(factory.url)).toHaveLength(before.length);
});

test("a command that changed waits until the user approves the new one", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "決済の API との契約");
  await expect(
    row.getByText("bun run contract --provider payments", { exact: true }),
  ).toBeVisible();
  await expect(
    row.getByText("bun run contract --provider payments --strict"),
  ).toBeVisible();

  // 認めると掛かる流し方を、押す前に見せる。
  await expect(
    row.getByRole("definition").filter({ hasText: "gh のログインを渡します" }),
  ).toHaveText("入（毎月31日 7:30）、gh のログインを渡します");

  await row.getByRole("button", { name: "新しいコマンドを認める" }).click();

  await expect(row).toHaveAccessibleDescription(
    "入（毎月31日 7:30）、gh のログインを渡します",
    { timeout: CONFIG_READ_MS },
  );
  await expect(
    row.getByText("bun run contract --provider payments", { exact: true }),
  ).toBeHidden();
});

test("a refused save keeps the dialog and what was typed, and tells why", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "依存の脆弱性");
  await row.getByRole("button", { name: "流し方を変更" }).click();
  const dialog = page.getByRole("dialog", { name: "定期の確認の設定" });
  await dialog.getByLabel("時刻").fill("07:30");

  // 設定のファイルが読めなくなり、行は登録を失う。
  let saves = 0;
  await page.route(
    (url) => url.pathname === CHECKS_API,
    async (route) => {
      if (route.request().method() === "PUT") {
        saves += 1;
        // 断るのは、ダイアログの保存だけ。
        if (saves > 1) {
          await route.continue();
          return;
        }
        await route.fulfill({
          status: 409,
          json: { error: "Conflict", reason: "config_unreadable" },
        });
        return;
      }
      const response = await route.fetch();
      const { items }: { items: ScheduledCheckRow[] } = await response.json();
      const unreadable = items
        .filter(({ setting }) => setting !== null)
        .map((item) => ({
          ...item,
          state: "config_unreadable",
          registration: null,
        }));
      await route.fulfill({ response, json: { items: unreadable } });
    },
  );
  await dialog.getByRole("button", { name: "保存" }).click();

  await expect(
    page.getByText("設定のファイルがないか、読めません").first(),
  ).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText(
    "設定のファイルを読めないので、保存できません。",
  );
  await expect(dialog.getByLabel("時刻")).toHaveValue("07:30");
  await expect(dialog.getByText("bun audit")).toBeVisible();

  // 開いたボタンがもうないので、フォーカスは行の名前へ移る。
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(row.getByText("依存の脆弱性acme/store-web")).toBeFocused();

  // ファイルを読めない間も、流すのをやめられる。
  await row.getByRole("button", { name: "切にする" }).press("Enter");
  await expect(
    page.getByText("「依存の脆弱性（acme/store-web）」を切にしました。"),
  ).toBeVisible();
});

test("deleting a check that left the file moves the focus to the heading", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "古い画像の検査");
  await row.getByRole("button", { name: "設定を削除" }).press("Enter");

  await expect(row).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "定期の確認", exact: true }),
  ).toBeFocused();
});

test("a repository that appears during a refresh is read after it", async ({
  factory,
  page,
}) => {
  const row = await openRow(page, factory.url, "古い画像の検査");
  let refreshes = 0;
  const first = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname === `${CHECKS_API}/refresh`,
    async (route) => {
      refreshes += 1;
      if (refreshes === 1) await first.promise;
      await route.fulfill({ status: 204 });
    },
  );
  await page.reload();
  await expect.poll(() => refreshes).toBe(1);

  // 読み直しの途中で、リポジトリが1つ増える。設定を削除すると、画面のデータが読み直される。
  await page.route(
    (url) => url.pathname === `/api/products/${PRODUCT_ID}`,
    async (route) => {
      const response = await route.fetch();
      const product: ProductDetail = await response.json();
      const [known] = product.repositories;
      if (known === undefined) throw new Error("No repository in the showcase");
      const added = { ...known, id: ADDED_ID, fullName: "acme/added" };
      const repositories = [...product.repositories, added];
      await route.fulfill({ response, json: { ...product, repositories } });
    },
  );
  await row.getByRole("button", { name: "設定を削除" }).click();
  await expect(
    page.getByRole("group", { name: "acme/added", exact: true }),
  ).toBeVisible();
  expect(refreshes).toBe(1);

  first.resolve();
  await expect.poll(() => refreshes).toBe(2);
});

test("deleting a product tells its name and that its checks were switched off", async ({
  factory,
  page,
}) => {
  await openRow(page, factory.url, "依存の脆弱性");
  await page.getByRole("button", { name: "削除", exact: true }).click();
  await page
    .getByRole("alertdialog", { name: "「ストア」を削除しますか？" })
    .getByRole("button", { name: "削除" })
    .click();

  const toast = toastWith(page, "定期の確認は切になりました。");
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("「ストア」を削除しました");
  expect(await cutTexts(toast)).toEqual([]);
});

test("a long name does not hide what happened to a check", async ({
  factory,
  page,
}) => {
  const fullName = `acme-online-store/${"storefront-web-application-".repeat(3)}main`;
  const name = "依存の脆弱性".repeat(8);
  await page.route(
    (url) => url.pathname === `/api/products/${PRODUCT_ID}`,
    async (route) => {
      const response = await route.fetch();
      const product: ProductDetail = await response.json();
      const repositories = product.repositories.map((repository) =>
        repository.fullName === "acme/store-web"
          ? { ...repository, fullName }
          : repository,
      );
      await route.fulfill({ response, json: { ...product, repositories } });
    },
  );
  await page.route(
    (url) => url.pathname === CHECKS_API,
    async (route) => {
      if (route.request().method() === "PUT") {
        await route.fulfill({ status: 204 });
        return;
      }
      const response = await route.fetch();
      const { items }: { items: ScheduledCheckRow[] } = await response.json();
      const [known] = items.filter((item) => item.name === "依存の脆弱性");
      if (known === undefined) throw new Error("No check in the showcase");
      const repository = { ...known.repository, fullName };
      const row = { ...known, name, repository, registration: null };
      await route.fulfill({
        response,
        json: { items: [{ ...row, state: "config_unreadable" }] },
      });
    },
  );
  await page.route(
    (url) =>
      url.pathname.startsWith(`/api/products/${PRODUCT_ID}/repositories/`),
    (route) => route.fulfill({ status: 204 }),
  );
  await openScreen(
    page,
    `${factory.url}/products/${PRODUCT_ID}/settings`,
    /ストア/,
  );
  const row = page.getByRole("group", { name: `${name}（${fullName}）` });

  await row.getByRole("button", { name: "切にする" }).click();
  const switchedOff = toastWith(page, "切にしました");
  await expect(switchedOff).toBeVisible();
  expect(await cutTexts(switchedOff)).toEqual([]);

  await page.getByRole("button", { name: `${fullName} の操作` }).click();
  await page.getByRole("menuitem", { name: /外す/ }).click();
  const note = "定期の確認の設定も消えました。";
  const removed = toastWith(page, note);
  await expect(removed).toBeVisible();
  // 名前は2行で切ってよいが、設定が消えたことは隠さない。
  expect((await cutTexts(removed)).join("")).not.toMatch(/設定|消えました/);
});
