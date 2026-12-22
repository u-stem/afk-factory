/**
 * 開始日時を、画面のキーボードだけで付けて、変えて、消せることと、時刻が来た項目が「予約」から「待機中」へ移ることを確かめる。
 *
 * 項目をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/principles.md の「開始日時の欄」と、docs/ui/list.md の「区切り」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { listItems, readItem } from "@e2e/pipeline/support";
import type { Locator, Page } from "@playwright/test";
import { apiOf, expectStatus } from "@tools/e2e-support/api";
import { READINESS_MISSING_TEXTS } from "@tools/fakes/fake-claude";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

const TITLE = "セールの案内を出す";
const RENAMED = "セールの案内を早めに出す";
const ADDED_PRODUCT = "閉じている間に足したプロダクト";
const FIELD = "開始日時";
const DAY_MS = 24 * 60 * 60 * 1000;

// 今から指定した日数だけ離れた日の、17:00。
function daysFromNow(days: number): Date {
  const at = new Date(Date.now() + days * DAY_MS);
  at.setHours(17, 0, 0, 0);
  return at;
}

// 日時の入力に、キーボードで打つ。打つ順は、Playwright の既定のロケール(en-US)の、月、日、年、時、分、午後である。
async function typeStart(input: Locator, at: Date): Promise<void> {
  const month = String(at.getMonth() + 1).padStart(2, "0");
  const day = String(at.getDate()).padStart(2, "0");
  await input.focus();
  // 前に打ったところ(午前か午後)にカーソルが残っていることがあるので、先頭の月まで戻す。
  for (let presses = 0; presses < 5; presses++) await input.press("ArrowLeft");
  await input.pressSequentially(`${month}${day}${at.getFullYear()}0500PM`);
}

// 明日の 9:00 を、日時の入力の値の形で書く。
function tomorrowMorning(): string {
  const at = new Date();
  at.setDate(at.getDate() + 1);
  const month = String(at.getMonth() + 1).padStart(2, "0");
  const day = String(at.getDate()).padStart(2, "0");
  return `${at.getFullYear()}-${month}-${day}T09:00`;
}

// 「開始日時を付ける」のメニューを開き、最後の「日時を指定」へ、キーボードで移る。
async function focusCustom(page: Page, open: Locator): Promise<void> {
  await open.press("Enter");
  // 開いた直後は、フォーカスがまだ項目に移っていない。移る前のキーは、項目を動かさない。
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(
    page.getByRole("menuitem", { name: "日時を指定" }),
  ).toBeFocused();
}

// 「開始日時を付ける」のメニューの「日時を指定」を、キーボードで選ぶ。
async function pickCustom(page: Page, open: Locator): Promise<void> {
  await focusCustom(page, open);
  await page.keyboard.press("Enter");
}

// 一覧の行と詳細に出る日付。年は、今年なら出ないので、月日と時刻だけを見る。
function written(at: Date): string {
  return `${at.getMonth() + 1}月${at.getDate()}日 17:00`;
}

function section(page: Page, name: RegExp): Locator {
  return page.getByRole("region", { name });
}

async function onlyItem(url: string) {
  const [item] = await listItems(url);
  return readItem(url, item?.id ?? "");
}

test("a start time is set, changed and removed with the keyboard", async ({
  factory,
  page,
}) => {
  const first = daysFromNow(2);
  const second = daysFromNow(3);
  await openScreen(page, `${factory.url}/auto`, "作業項目");

  await test.step("set it while adding an item", async () => {
    await page.getByRole("button", { name: "項目を追加" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
    await page.keyboard.type(TITLE);
    const open = dialog.getByRole("button", { name: "開始日時を付ける" });
    await pickCustom(page, open);
    const input = dialog.getByLabel(FIELD, { exact: true });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(tomorrowMorning());

    // 途中までの日時は、値が空になる。付けなかったことにせず、送る前に断る。
    await page.keyboard.press("Backspace");
    await expect(input).toHaveValue("");
    await page.keyboard.press("Control+Enter");
    await expect(
      dialog.getByText("日付と時刻を最後まで入力してください。"),
    ).toBeVisible();
    await expect(input).toBeFocused();

    await dialog.getByRole("button", { name: "開始日時を消す" }).press("Enter");
    await expect(open).toBeFocused();
    await pickCustom(page, open);
    await expect(input).toBeFocused();
    await typeStart(input, first);
    await page.keyboard.press("Control+Enter");
    await expect(dialog).toBeHidden();

    await expect(
      section(page, /^予約/).getByRole("listitem").filter({ hasText: TITLE }),
    ).toContainText(`${written(first)} から`);
    expect((await onlyItem(factory.url)).startAfter).toBe(first.toISOString());
  });

  await page.getByRole("link", { name: TITLE }).press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
  const shown = page.getByRole("term").filter({ hasText: FIELD });
  const time = page
    .getByRole("definition")
    .filter({ hasText: written(second) });
  await expect(
    page.getByRole("definition").filter({ hasText: written(first) }),
  ).toBeVisible();
  const edit = page.getByRole("button", { name: "編集" });
  const dialog = page.getByRole("dialog", { name: "作業項目を編集" });
  const input = dialog.getByLabel(FIELD, { exact: true });

  await test.step("a time that passed is refused under the field, and the item stays as it was", async () => {
    await edit.press("Enter");
    await typeStart(input, daysFromNow(-2));
    await page.keyboard.press("Control+Enter");

    await expect(
      dialog.getByText("今より後で、366日以内の日時にしてください。"),
    ).toBeVisible();
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toBeFocused();
    expect((await onlyItem(factory.url)).startAfter).toBe(first.toISOString());
  });

  await test.step("the readiness check does not see the time, so its error stays", async () => {
    await dialog.getByRole("button", { name: "不足を確かめる" }).press("Enter");

    await expect(dialog.getByText(READINESS_MISSING_TEXTS[0])).toBeVisible();
    await expect(
      dialog.getByText("今より後で、366日以内の日時にしてください。"),
    ).toBeVisible();
  });

  await test.step("change it", async () => {
    await typeStart(input, second);
    await page.keyboard.press("Control+Enter");
    await expect(dialog).toBeHidden();

    await expect(time).toBeVisible();
    expect((await onlyItem(factory.url)).startAfter).toBe(second.toISOString());
  });

  await test.step("a partly erased time is not kept as a removal when the dialog closes", async () => {
    await edit.press("Enter");
    const saved = await input.inputValue();
    await input.press("Backspace");
    await expect(input).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    // 閉じている間に画面が読み直されても、下書きは「消した」に書き換わらない。
    // 下書きを書く処理は、プロダクトの一覧が変わると動く。足したプロダクトが画面に出れば、その処理も済んでいる。
    await expectStatus(
      apiOf(factory.url).products.$post({ json: { name: ADDED_PRODUCT } }),
      201,
      "POST products",
    );
    const added = page.getByRole("link", { name: ADDED_PRODUCT });
    await expect(added).toBeHidden();
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange")),
    );
    await expect(added).toBeVisible();

    await edit.press("Enter");
    await expect(input).toHaveValue(saved);
    await dialog.getByRole("textbox", { name: "タイトル" }).fill(RENAMED);
    await page.keyboard.press("Control+Enter");
    await expect(dialog).toBeHidden();

    await expect(page.getByRole("heading", { level: 1 })).toHaveText(RENAMED);
    expect((await onlyItem(factory.url)).startAfter).toBe(second.toISOString());
  });

  await test.step("a removal is kept in the draft", async () => {
    await edit.press("Enter");
    await dialog.getByRole("button", { name: "開始日時を消す" }).press("Enter");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await edit.press("Enter");
    await expect(
      dialog.getByRole("button", { name: "開始日時を付ける" }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "破棄" }).press("Enter");
    await expect(dialog).toBeHidden();
  });

  await test.step("remove it", async () => {
    await edit.press("Enter");
    await dialog.getByRole("button", { name: "開始日時を消す" }).press("Enter");
    await page.keyboard.press("Control+Enter");
    await expect(dialog).toBeHidden();

    await expect(shown).toBeHidden();
    expect((await onlyItem(factory.url)).startAfter).toBeNull();
  });
});

test("two presses of Enter put tomorrow morning in the field", async ({
  factory,
  page,
}) => {
  // 21:00 を過ぎた画面にする。「今夜」が出ないので、明日の朝が先頭に来る。日付は今日のままなので、サーバーも受ける。
  const late = new Date();
  late.setHours(22, 0, 0, 0);
  await page.clock.setFixedTime(late);
  await openScreen(page, `${factory.url}/auto`, "作業項目");
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await page.keyboard.type(TITLE);

  await dialog.getByRole("button", { name: "開始日時を付ける" }).press("Enter");
  // 年は、明日が来年になる大晦日だけ付く。
  await expect(
    page.getByRole("menuitem", {
      name: /^明日の朝\s*(?:\d+年)?\d+月\d+日 9:00$/,
    }),
  ).toBeFocused();
  await expect(page.getByRole("menuitem", { name: /^今夜/ })).toHaveCount(0);
  await page.keyboard.press("Enter");

  const input = dialog.getByLabel(FIELD, { exact: true });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(tomorrowMorning());
  await page.keyboard.press("Control+Enter");
  await expect(dialog).toBeHidden();
  expect((await onlyItem(factory.url)).startAfter).toBe(
    new Date(tomorrowMorning()).toISOString(),
  );
});

test("saving right after choosing to enter a time keeps tomorrow morning", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/auto`, "作業項目");
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await page.keyboard.type(TITLE);
  await pickCustom(
    page,
    dialog.getByRole("button", { name: "開始日時を付ける" }),
  );

  // メニューが閉じる動きを待たずに保存する。
  await page.keyboard.press("Control+Enter");

  await expect(dialog).toBeHidden();
  expect((await onlyItem(factory.url)).startAfter).toBe(
    new Date(tomorrowMorning()).toISOString(),
  );
});

test("the save shortcut on a menu item only picks it", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/auto`, "作業項目");
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await page.keyboard.type(TITLE);
  await focusCustom(
    page,
    dialog.getByRole("button", { name: "開始日時を付ける" }),
  );

  await page.keyboard.press("Control+Enter");

  const input = dialog.getByLabel(FIELD, { exact: true });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(tomorrowMorning());
  expect(await listItems(factory.url)).toHaveLength(0);
});

test("a save refused while the menu closes keeps the focus on the field with the error", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/auto`, "作業項目");
  // 断りの応答が、閉じる動きの間に必ず届くよう、動きを長くする。
  await page.addStyleTag({
    content:
      '[role="menu"][data-state="closed"] { animation-duration: 2s !important; }',
  });
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await pickCustom(
    page,
    dialog.getByRole("button", { name: "開始日時を付ける" }),
  );

  await page.keyboard.press("Control+Enter");

  // 閉じる間は、ダイアログが読み上げから外れているので、ロールではなく、フォーカスのある要素で見る。
  const title = page.locator('input[aria-invalid="true"]');
  await expect(title).toBeFocused();
  await expect(page.getByRole("menu")).toBeVisible();
  const input = dialog.getByLabel(FIELD, { exact: true });
  await expect(input).toHaveValue(tomorrowMorning());
  await expect(title).toBeFocused();
});

test("an item moves from the scheduled section to the queue at its start time, without a reload", async ({
  factory,
  page,
}) => {
  const add = (title: string, startAfter: string | null) =>
    expectStatus(
      apiOf(factory.url)["work-items"].$post({
        json: {
          title,
          kind: "chore",
          description: "",
          productId: null,
          repository: null,
          startAfter,
        },
      }),
      201,
      "POST work-items",
    );
  await add("先の項目", null);
  await add(TITLE, new Date(Date.now() + 60 * 60 * 1000).toISOString());
  await add("後の項目", null);
  // ページの時計だけを進める。サーバーの時計は進まないので、移すのは、読み直しではなく画面である。
  await page.clock.install();
  await openScreen(page, `${factory.url}/auto`, "作業項目");
  const scheduled = section(page, /^予約/);
  const queued = section(page, /^待機中/).getByRole("listitem");
  await expect(scheduled.getByRole("listitem")).toHaveCount(1);
  await expect(queued).toHaveCount(2);

  await page.clock.fastForward("01:01:00");

  await expect(scheduled).toBeHidden();
  await expect(queued).toHaveCount(3);
  await expect(queued.nth(1)).toContainText(TITLE);
});

test("the field goes back to its button for the next item when adding continues", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/auto`, "作業項目");
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  const input = dialog.getByLabel(FIELD, { exact: true });
  const title = dialog.getByRole("textbox", { name: "タイトル" });
  await dialog.getByRole("switch", { name: "続けて追加" }).press("Space");
  await title.fill(TITLE);
  await pickCustom(
    page,
    dialog.getByRole("button", { name: "開始日時を付ける" }),
  );
  await expect(input).toBeFocused();
  await typeStart(input, daysFromNow(2));

  await page.keyboard.press("Control+Enter");

  await expect(title).toHaveValue("");
  await expect(title).toBeFocused();
  await expect(input).toBeHidden();
  await expect(
    dialog.getByRole("button", { name: "開始日時を付ける" }),
  ).toBeVisible();
});
