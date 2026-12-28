/**
 * 「録画を残す」の欄が、録画のコマンドを持つリポジトリの、機能、不具合、改善だけに出ることと、
 * 入れて足したタスクが、読み込み直しても、欄が隠れても、入のままであることを確かめる。
 *
 * タスクをサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/principles.md の「録画の欄」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { listItems, readItem, registerProduct } from "@e2e/pipeline/support";
import type { Locator, Page } from "@playwright/test";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

const TITLE = "カートの合計を直す";
const HIDDEN = "在庫の表示を直す";
const RENAMED = "カートの合計を正しくする";
// 録画のコマンドを持つリポジトリと、持たないリポジトリ(tools/fakes/origins.ts)。
const RECORDS = "acme/store-web";
const DOES_NOT_RECORD = "acme/store-mobile";
// 設定のファイルは、着手の確かめ(15秒の間隔)が読む。
const CONFIG_READ_MS = 60_000;

async function readSetups(url: string) {
  const response = await expectStatus(
    apiOf(url)["repository-setups"].$get(),
    200,
    "GET repository-setups",
  );
  return (await response.json()).items.map(
    ({ repository, config, recording }) => ({ repository, config, recording }),
  );
}

async function chooseRepository(
  page: Page,
  dialog: Locator,
  repository: string,
): Promise<void> {
  await dialog.getByRole("button", { name: /^リポジトリ/ }).press("Enter");
  await page.getByRole("menuitemradio", { name: repository }).press("Enter");
  await expect(
    dialog.getByRole("button", { name: `リポジトリ: ${repository}` }),
  ).toBeFocused();
}

async function chooseKind(
  page: Page,
  dialog: Locator,
  kind: string,
): Promise<void> {
  await dialog.getByRole("button", { name: /^種別/ }).press("Enter");
  await page.getByRole("menuitemradio", { name: kind }).press("Enter");
}

// 録画の札のメニューで、入切を替える。続けて選べるメニューなので、Esc で閉じる。
async function toggleRecording(page: Page, chip: Locator): Promise<void> {
  await chip.press("Enter");
  const box = page.getByRole("menuitemcheckbox", { name: "録画を残す" });
  await expect(box).toContainText("画面を変えたときだけ録ります");
  await box.press("Space");
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
  await expect(chip).toBeFocused();
}

test("an item added with the recording turned on keeps it, also while the field is hidden", async ({
  factory,
  page,
}) => {
  test.setTimeout(CONFIG_READ_MS * 2);
  await registerProduct(factory.url, "ストア", [RECORDS, DOES_NOT_RECORD]);
  await expect
    .poll(() => readSetups(factory.url), { timeout: CONFIG_READ_MS })
    .toEqual(
      expect.arrayContaining([
        { repository: RECORDS, config: "present", recording: true },
        { repository: DOES_NOT_RECORD, config: "present", recording: false },
      ]),
    );
  await openScreen(page, factory.url, "タスク");
  const add = page.getByRole("dialog", { name: "タスクを追加" });
  const edit = page.getByRole("dialog", { name: "タスクを編集" });
  const fieldOf = (dialog: Locator) =>
    dialog.getByRole("button", { name: /^録画を残す/ });
  // 入れると、札の名前に「入」が付く。
  const ON = "録画を残す";
  const OFF = "録画";

  await test.step("the field follows the repository and the kind, and keeps its value", async () => {
    await page.getByRole("button", { name: "タスクを追加" }).press("Enter");
    await add.getByRole("textbox", { name: "タイトル" }).fill(TITLE);
    await chooseRepository(page, add, DOES_NOT_RECORD);
    await expect(fieldOf(add)).toBeHidden();
    await chooseRepository(page, add, RECORDS);
    await expect(fieldOf(add)).toHaveText(OFF);
    await toggleRecording(page, fieldOf(add));
    await expect(fieldOf(add)).toHaveText(ON);

    await chooseKind(page, add, "調査");
    await expect(fieldOf(add)).toBeHidden();
    await chooseKind(page, add, "改善");
    await expect(fieldOf(add)).toHaveText(ON);
  });

  await test.step("the added item is still on after a reload", async () => {
    await page.keyboard.press("Control+Enter");
    await expect(add).toBeHidden();
    await page.getByRole("link", { name: TITLE }).press("Enter");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
    await page.reload();

    await page.getByRole("button", { name: "編集" }).press("Enter");

    await expect(fieldOf(edit)).toHaveText(ON);
  });

  const [added] = await listItems(factory.url);
  const id = added?.id ?? "";

  await test.step("saving while the field is hidden does not change the item", async () => {
    await chooseRepository(page, edit, DOES_NOT_RECORD);
    await expect(fieldOf(edit)).toBeHidden();
    await edit.getByRole("textbox", { name: "タイトル" }).fill(RENAMED);
    await page.keyboard.press("Control+Enter");
    await expect(edit).toBeHidden();

    const saved = await readItem(factory.url, id);
    expect([saved.title, saved.repository, saved.recording]).toEqual([
      RENAMED,
      DOES_NOT_RECORD,
      true,
    ]);
  });

  await test.step("the field comes back with the repository, and can be turned off", async () => {
    await page.getByRole("button", { name: "編集" }).press("Enter");
    await chooseRepository(page, edit, RECORDS);
    await expect(fieldOf(edit)).toHaveText(ON);
    await toggleRecording(page, fieldOf(edit));
    await page.keyboard.press("Control+Enter");
    await expect(edit).toBeHidden();

    expect((await readItem(factory.url, id)).recording).toBe(false);
  });

  await test.step("adding while the field is hidden keeps the value that was turned on", async () => {
    await openScreen(page, factory.url, "タスク");
    await page.getByRole("button", { name: "タスクを追加" }).press("Enter");
    await add.getByRole("textbox", { name: "タイトル" }).fill(HIDDEN);
    await chooseRepository(page, add, RECORDS);
    await toggleRecording(page, fieldOf(add));
    await expect(fieldOf(add)).toHaveText(ON);
    await chooseRepository(page, add, DOES_NOT_RECORD);
    await expect(fieldOf(add)).toBeHidden();
    await page.keyboard.press("Control+Enter");
    await expect(add).toBeHidden();

    const hidden = (await listItems(factory.url)).find(
      (item) => item.title === HIDDEN,
    );
    const saved = await readItem(factory.url, hidden?.id ?? "");
    expect([saved.repository, saved.recording]).toEqual([
      DOES_NOT_RECORD,
      true,
    ]);
  });
});
