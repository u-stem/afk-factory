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

// 今日の日のボタンから、キーボードで日を選ぶ。フォーカスは、カレンダーの中の今日にある。
async function pickDaysFromToday(page: Page, days: number): Promise<void> {
  for (let presses = 0; presses < days; presses++) {
    await page.keyboard.press("ArrowRight");
  }
  await page.keyboard.press("Enter");
}

// ポップオーバーの、カレンダーの日か時刻の欄に届くまで、Tab で進む。
async function tabTo(page: Page, target: Locator): Promise<void> {
  await expect(async () => {
    await page.keyboard.press("Tab");
    await expect(target).toBeFocused({ timeout: 200 });
  }).toPass();
}

function pickerOf(page: Page): Locator {
  return page.getByRole("dialog", { name: "開始日時を選ぶ" });
}

// カレンダーの中の、Tab で止まる日。
function currentDay(page: Page): Locator {
  return pickerOf(page).getByRole("grid").locator('button[tabindex="0"]');
}

function timeOf(page: Page): Locator {
  return pickerOf(page).getByLabel("時刻");
}

function dayButton(page: Page, day: string): Locator {
  return pickerOf(page)
    .getByRole("grid")
    .getByRole("button", { name: new RegExp(`年${day}`) });
}

function tomorrowMorning(): Date {
  const at = new Date();
  at.setDate(at.getDate() + 1);
  at.setHours(9, 0, 0, 0);
  return at;
}

// 引き金に出る日時。年は、明日が来年になる大晦日だけ付く。
function triggerText(at: Date): RegExp {
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
  return new RegExp(
    `^(?:\\d+年)?${at.getMonth() + 1}月${at.getDate()}日（.）\\s*${time}$`,
  );
}

// 「開始日時を付ける」を押し、先頭の候補にフォーカスが移るまで待つ。
async function openPicker(page: Page, open: Locator): Promise<void> {
  await open.press("Enter");
  await expect(
    pickerOf(page)
      .getByRole("group", { name: "候補" })
      .getByRole("button")
      .first(),
  ).toBeFocused();
}

// 「明日の朝」の候補へ、キーボードで移る。21:00 を過ぎると「今夜」が出ないので、場所は決めない。
async function focusTomorrow(page: Page, open: Locator): Promise<void> {
  await openPicker(page, open);
  const choice = pickerOf(page).getByRole("button", { name: /^明日の朝/ });
  if (!(await choice.evaluate((el) => el === document.activeElement))) {
    await tabTo(page, choice);
  }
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
    await openPicker(page, open);
    await tabTo(page, currentDay(page));
    await pickDaysFromToday(page, 2);
    // 日を選んでも閉じず、選んだ日にフォーカスが残る。
    const trigger = dialog.getByLabel(FIELD, { exact: true });
    await expect(timeOf(page)).toHaveValue("09:00");
    await expect(currentDay(page)).toBeFocused();
    await tabTo(page, timeOf(page));
    await page.keyboard.type("0500PM");
    await expect(trigger).toHaveText(triggerText(first));

    // Esc は、ポップオーバーだけを閉じる。
    await page.keyboard.press("Escape");
    await expect(pickerOf(page)).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(trigger).toBeFocused();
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
  const trigger = dialog.getByLabel(FIELD, { exact: true });
  const refused = dialog.getByText(
    "今より後で、366日以内の日時にしてください。",
  );

  await test.step("a time that passed is refused under the field, and the item stays as it was", async () => {
    await edit.press("Enter");
    await trigger.press("Enter");
    // 付いているときは、選んである日から始まる。
    await expect(currentDay(page)).toBeFocused();
    await expect(currentDay(page)).toHaveAccessibleName(/選択済み$/);
    // 今日の 0:00 は、いつも過ぎている。
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await tabTo(page, timeOf(page));
    await page.keyboard.type("1200AM");
    await page.keyboard.press("Enter");
    await expect(pickerOf(page)).toBeHidden();
    await page.keyboard.press("Control+Enter");

    await expect(refused).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-invalid", "true");
    await expect(trigger).toBeFocused();
    expect((await onlyItem(factory.url)).startAfter).toBe(first.toISOString());
  });

  await test.step("the readiness check does not see the time, so its error stays", async () => {
    await dialog.getByRole("button", { name: "不足を確かめる" }).press("Enter");

    await expect(dialog.getByText(READINESS_MISSING_TEXTS[0])).toBeVisible();
    await expect(refused).toBeVisible();
  });

  await test.step("changing it clears its error", async () => {
    await trigger.press("Enter");
    await expect(currentDay(page)).toBeFocused();
    await pickDaysFromToday(page, 3);
    await expect(refused).toBeHidden();
    await tabTo(page, timeOf(page));
    await page.keyboard.type("0500PM");
    await page.keyboard.press("Escape");
    await expect(trigger).toHaveText(triggerText(second));
    await page.keyboard.press("Control+Enter");
    await expect(dialog).toBeHidden();

    await expect(time).toBeVisible();
    expect((await onlyItem(factory.url)).startAfter).toBe(second.toISOString());
  });

  await test.step("a draft that another tab wrote stays while the dialog is closed", async () => {
    await edit.press("Enter");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    const other = await page.context().newPage();
    await other.goto(page.url());
    await other.getByRole("button", { name: "編集" }).press("Enter");
    await other.getByRole("textbox", { name: "タイトル" }).fill(RENAMED);
    await other.close();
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
    await expect(dialog.getByRole("textbox", { name: "タイトル" })).toHaveValue(
      RENAMED,
    );
    await page.keyboard.press("Control+Enter");
    await expect(dialog).toBeHidden();

    await expect(page.getByRole("heading", { level: 1 })).toHaveText(RENAMED);
    expect((await onlyItem(factory.url)).startAfter).toBe(second.toISOString());
  });

  await test.step("a removal is kept in the draft", async () => {
    await edit.press("Enter");
    await dialog.getByRole("button", { name: "開始日時を消す" }).press("Enter");
    await expect(
      dialog.getByRole("button", { name: "開始日時を付ける" }),
    ).toBeFocused();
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

test("two presses of Enter set tomorrow morning", async ({ factory, page }) => {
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
    pickerOf(page).getByRole("button", {
      name: /^明日の朝\s*(?:\d+年)?\d+月\d+日 9:00$/,
    }),
  ).toBeFocused();
  await expect(
    pickerOf(page).getByRole("button", { name: /^今夜/ }),
  ).toHaveCount(0);
  await page.keyboard.press("Enter");

  const trigger = dialog.getByLabel(FIELD, { exact: true });
  await expect(pickerOf(page)).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveText(triggerText(tomorrowMorning()));
  await page.keyboard.press("Control+Enter");
  await expect(dialog).toBeHidden();
  expect((await onlyItem(factory.url)).startAfter).toBe(
    tomorrowMorning().toISOString(),
  );
});

test("saving right after picking a choice keeps its time", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/auto`, "作業項目");
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await page.keyboard.type(TITLE);
  await focusTomorrow(
    page,
    dialog.getByRole("button", { name: "開始日時を付ける" }),
  );

  // ポップオーバーが閉じる動きを待たずに保存する。
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+Enter");

  await expect(dialog).toBeHidden();
  expect((await onlyItem(factory.url)).startAfter).toBe(
    tomorrowMorning().toISOString(),
  );
});

test("the save shortcut on a choice only picks it", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/auto`, "作業項目");
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await page.keyboard.type(TITLE);
  await focusTomorrow(
    page,
    dialog.getByRole("button", { name: "開始日時を付ける" }),
  );

  await page.keyboard.press("Control+Enter");

  const trigger = dialog.getByLabel(FIELD, { exact: true });
  await expect(pickerOf(page)).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveText(triggerText(tomorrowMorning()));
  expect(await listItems(factory.url)).toHaveLength(0);
});

test("a save refused while the picker closes keeps the focus on the field with the error", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/auto`, "作業項目");
  // 断りの応答が、閉じる動きの間に必ず届くよう、動きを長くする。
  await page.addStyleTag({
    content:
      '[data-slot="popover-content"][data-state="closed"] { animation-duration: 2s !important; }',
  });
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await focusTomorrow(
    page,
    dialog.getByRole("button", { name: "開始日時を付ける" }),
  );
  await page.keyboard.press("Enter");

  await page.keyboard.press("Control+Enter");

  const title = dialog.getByRole("textbox", { name: "タイトル" });
  await expect(title).toHaveAttribute("aria-invalid", "true");
  await expect(title).toBeFocused();
  await expect(pickerOf(page)).toBeVisible();
  await expect(pickerOf(page)).toBeHidden();
  await expect(title).toBeFocused();
});

test("the calendar and the time field keep to the days and times that can be picked", async ({
  factory,
  page,
}) => {
  // 月の終わりの午後にする。保存はしないので、サーバーの時計とずれてよい。
  await page.clock.setFixedTime(new Date(2026, 11, 30, 14, 30));
  await openScreen(page, `${factory.url}/auto`, "作業項目");
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  const trigger = dialog.getByLabel(FIELD, { exact: true });
  await openPicker(
    page,
    dialog.getByRole("button", { name: "開始日時を付ける" }),
  );
  const picker = pickerOf(page);
  // 開く動きの拡大に左右されない高さで比べる。
  const height = () =>
    picker.evaluate((element) =>
      element instanceof HTMLElement ? element.offsetHeight : undefined,
    );
  const opened = await height();
  const caption = picker.getByRole("status");
  await expect(caption).toHaveText("2026年12月");
  await expect(dayButton(page, "12月29日")).toBeDisabled();
  await expect(currentDay(page)).toHaveAccessibleName(/^今日、/);

  // 日を選ぶまで、時刻の欄は、フォーカスを受けて理由を伝え、打っても変わらない。
  const timeNote = "日を選ぶと、時刻を直せます。";
  await tabTo(page, timeOf(page));
  await expect(timeOf(page)).toHaveAttribute("aria-disabled", "true");
  await expect(timeOf(page)).toHaveAccessibleDescription(timeNote);
  await expect(picker.getByText(timeNote)).toBeVisible();
  await page.keyboard.type("0500PM");
  await expect(timeOf(page)).toHaveValue("");
  await expect(trigger).toBeHidden();

  // 9:00 を過ぎた今日は、次の正時から始める。
  await dayButton(page, "12月30日").press("Enter");
  await expect(trigger).toHaveText("12月30日（水） 15:00");
  await expect(picker.getByText(timeNote)).toBeHidden();
  await expect(timeOf(page)).toHaveAccessibleDescription("");
  expect(await height()).toBe(opened);

  // 途中まで消しても、前の時刻を保ち、欄を離れると戻る。
  await tabTo(page, timeOf(page));
  await page.keyboard.press("Backspace");
  await expect(timeOf(page)).toHaveValue("");
  await expect(trigger).toHaveText("12月30日（水） 15:00");
  await page.keyboard.press("Shift+Tab");
  await expect(timeOf(page)).toHaveValue("15:00");

  // 矢印で月をまたいでも、時刻と高さを保つ。
  await tabTo(page, currentDay(page));
  await pickDaysFromToday(page, 2);
  await expect(caption).toHaveText("2027年1月");
  await expect(trigger).toHaveText("2027年1月1日（金） 15:00");
  await expect(currentDay(page)).toBeFocused();
  expect(await height()).toBe(opened);

  // 次の月の日を押すと、その月へ移り、フォーカスも選んだ日に残る。
  await dayButton(page, "2月1日").click();
  await expect(caption).toHaveText("2027年2月");
  await expect(currentDay(page)).toBeFocused();
  await expect(currentDay(page)).toHaveAccessibleName(/2月1日.*選択済み$/);
  expect(await height()).toBe(opened);

  // 月を替えても、押したボタンにフォーカスが残り、続けて押せる。
  const next = picker.getByRole("button", { name: "次の月へ" });
  await next.press("Enter");
  await expect(caption).toHaveText("2027年3月");
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(caption).toHaveText("2027年4月");
  await expect(next).toBeFocused();

  // 365日先が、選べる最後の日である。
  for (let months = 0; months < 8; months++) await next.click();
  await expect(caption).toHaveText("2027年12月");
  await expect(next).toBeDisabled();
  await expect(dayButton(page, "12月30日")).toBeEnabled();
  await expect(dayButton(page, "12月31日")).toBeDisabled();
  expect(await height()).toBe(opened);

  // いちばん長い日時も、広い幅でも狭い幅でも、省かずに出す。
  await dayButton(page, "12月30日").press("Enter");
  await tabTo(page, timeOf(page));
  await page.keyboard.type("0900PM");
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  const label = trigger.getByText("2027年12月30日（木） 21:00");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(label).toBeVisible();
    expect(
      await label.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0);
  }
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
  const title = dialog.getByRole("textbox", { name: "タイトル" });
  await dialog.getByRole("switch", { name: "続けて追加" }).press("Space");
  await title.fill(TITLE);
  await focusTomorrow(
    page,
    dialog.getByRole("button", { name: "開始日時を付ける" }),
  );
  await page.keyboard.press("Enter");
  await expect(pickerOf(page)).toBeHidden();

  await page.keyboard.press("Control+Enter");

  await expect(title).toHaveValue("");
  await expect(title).toBeFocused();
  await expect(dialog.getByLabel(FIELD, { exact: true })).toBeHidden();
  await expect(
    dialog.getByRole("button", { name: "開始日時を付ける" }),
  ).toBeVisible();
});
