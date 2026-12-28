/**
 * スマホの幅の、タスクの追加と編集の画面を確かめる。題と説明を枠なしで書き、ほかの欄は、下に並ぶ札から面を開いて選ぶ。
 *
 * 追加も編集も送らない。サーバーの状態を変えないので、共有のサーバーで流せる。送る動きは phone-add-save.e2e.ts にある。
 * 決まりの SSOT は docs/ui/principles.md の「スマホの入力の画面」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Locator, Page } from "@playwright/test";
import { READINESS_MISSING_TEXTS } from "@tools/fakes/fake-claude";

import { chooseFiles, pngFile } from "./image-input";
import { openScreen } from "./screen";

const PHONE = { width: 390, height: 844 };

test.beforeEach(({ page }) => page.setViewportSize(PHONE));

async function openComposer(page: Page): Promise<Locator> {
  await openScreen(page, "/", "タスク");
  await page.getByRole("button", { name: "タスクを追加" }).press("Enter");
  const composer = page.getByRole("dialog", { name: "タスクを追加" });
  await expect(titleOf(composer)).toBeFocused();
  return composer;
}

const titleOf = (composer: Locator) =>
  composer.getByRole("textbox", { name: "タイトル" });
const descriptionOf = (composer: Locator) =>
  composer.getByRole("textbox", { name: "説明" });

const KEYBOARD_HEIGHT = 336;

// スマホのキーボードが出たときの知らせを起こす。見えている範囲だけが縮み、レイアウトの範囲は変わらない。
async function raiseKeyboard(page: Page): Promise<void> {
  await page.evaluate((keyboard) => {
    const viewport = window.visualViewport;
    if (viewport === null) throw new Error("no visual viewport");
    Object.defineProperty(viewport, "height", {
      configurable: true,
      value: window.innerHeight - keyboard,
    });
    viewport.dispatchEvent(new Event("resize"));
  }, KEYBOARD_HEIGHT);
}

// キーボードが占める所の、まん中にある要素が、画面の中のものか。違えば、後ろの一覧が透けて見える。
const coversBehindKeyboard = (dialog: Locator) =>
  dialog.evaluate(
    (element, keyboard) =>
      element.contains(
        document.elementFromPoint(
          window.innerWidth / 2,
          window.innerHeight - keyboard / 2,
        ),
      ),
    KEYBOARD_HEIGHT,
  );

async function chooseFromMenu(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "その他の操作" }).press("Enter");
  await page.getByRole("menuitem", { name }).press("Enter");
}

test("the composer starts at the title, and Enter moves on to an empty description", async ({
  page,
}) => {
  const composer = await openComposer(page);
  await expect(descriptionOf(composer)).toHaveValue("");

  await page.keyboard.type("検索を速くする");
  await page.keyboard.press("Enter");

  await expect(titleOf(composer)).toHaveValue("検索を速くする");
  await expect(descriptionOf(composer)).toBeFocused();
});

test("a choice from the sheet shows on its chip, and Escape closes only the sheet", async ({
  page,
}) => {
  const composer = await openComposer(page);
  const kind = composer.getByRole("button", { name: "種別: 機能" });
  await kind.press("Enter");
  const sheet = page.getByRole("dialog", { name: "種別" });
  await expect(sheet.getByRole("radio", { name: "機能" })).toBeChecked();

  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(kind).toBeFocused();
  await kind.press("Enter");
  await sheet.getByRole("radio", { name: "不具合" }).press("Enter");

  await expect(sheet).toBeHidden();
  await expect(
    composer.getByRole("button", { name: "種別: 不具合" }),
  ).toBeFocused();
});

test("a defect also takes the item that caused it", async ({ page }) => {
  const composer = await openComposer(page);
  const cause = composer.getByRole("button", { name: "原因のタスク: なし" });
  await expect(cause).toBeHidden();
  await composer.getByRole("button", { name: "種別: 機能" }).press("Enter");
  await page.getByRole("radio", { name: "不具合" }).press("Enter");

  await cause.press("Enter");
  const sheet = page.getByRole("dialog", { name: "原因のタスク" });
  await sheet.getByRole("combobox").fill("検索の結果に、在庫の有無を出す");
  // 候補は、面を開いてから読む。
  await expect(sheet.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");

  await expect(sheet).toBeHidden();
  await expect(
    composer.getByRole("button", {
      name: /^原因のタスク: AFK-\d+ 検索の結果に、在庫の有無を出す$/,
    }),
  ).toBeVisible();
});

test("picking documents takes the flow back from the factory", async ({
  page,
}) => {
  const composer = await openComposer(page);
  await composer.getByRole("button", { name: "流れ: おまかせ" }).press("Enter");
  const sheet = page.getByRole("dialog", { name: "流れ" });
  const factory = sheet.getByRole("checkbox", { name: "ファクトリーに任せる" });
  await expect(factory).toBeChecked();

  await sheet.getByRole("checkbox", { name: "要件を決める" }).press("Space");
  await sheet.getByRole("checkbox", { name: "設計を書く" }).press("Space");

  await expect(factory).not.toBeChecked();
  await sheet.getByRole("button", { name: "閉じる" }).press("Enter");
  await expect(
    composer.getByRole("button", { name: "流れ: 要件、設計" }),
  ).toBeFocused();
});

test("a start time is set and removed from its sheet", async ({ page }) => {
  const composer = await openComposer(page);
  await composer.getByRole("button", { name: "開始日時" }).press("Enter");
  const sheet = page.getByRole("dialog", { name: "開始日時" });
  await sheet.getByRole("button", { name: /^明日の朝/ }).press("Enter");
  await expect(sheet).toBeHidden();
  const chip = composer.getByRole("button", { name: /^開始日時: .+ 9:00$/ });

  await chip.press("Enter");
  await sheet.getByRole("button", { name: "開始日時を消す" }).press("Enter");

  await expect(sheet).toBeHidden();
  await expect(chip).toBeHidden();
  await expect(
    composer.getByRole("button", { name: "開始日時" }),
  ).toBeFocused();
});

test("images are attached from their chip and shown under the description", async ({
  page,
}) => {
  const composer = await openComposer(page);
  // 説明が長いと、画像の並びは、見える範囲の外にできる。
  await descriptionOf(composer).fill("長い説明。\n".repeat(60));
  await composer.evaluate((dialog) => {
    for (const box of dialog.querySelectorAll("div")) box.scrollTop = 0;
  });

  await chooseFiles(page, [pngFile("a.png"), pngFile("b.png")]);

  await expect(composer.getByRole("img", { name: "画像2" })).toBeInViewport({
    ratio: 1,
  });
  await composer.getByRole("button", { name: "画像2を外す" }).press("Enter");
  await expect(
    composer.getByRole("button", { name: "画像を付ける（1枚）" }),
  ).toBeFocused();
});

test("the headings of the template take in what is already written", async ({
  page,
}) => {
  const composer = await openComposer(page);
  await descriptionOf(composer).fill("経理が、手で写しているため。");

  await chooseFromMenu(page, "見出しを入れる");

  await expect(descriptionOf(composer)).toHaveValue(
    /^## 目的\n経理が、手で写しているため。\n\n## 受け入れ条件\n/,
  );
  await expect(descriptionOf(composer)).toBeFocused();
  await page.getByRole("button", { name: "その他の操作" }).press("Enter");
  await expect(
    page.getByRole("menuitem", { name: "見出しを入れる" }),
  ).toBeHidden();
});

test("the headings can start an empty description", async ({ page }) => {
  const composer = await openComposer(page);

  await chooseFromMenu(page, "見出しを入れる");

  await expect(descriptionOf(composer)).toHaveValue(/^## 目的\n<!-- /);
});

test("the preview opens over the composer with the description that would be saved", async ({
  page,
}) => {
  const composer = await openComposer(page);
  await descriptionOf(composer).fill("## 背景\n\n**経理**が使います。");

  await chooseFromMenu(page, "プレビュー");

  const preview = page.getByRole("dialog", { name: "プレビュー" });
  await expect(preview.getByRole("heading", { name: "背景" })).toBeVisible();
  await expect(preview.getByText("経理が使います。")).toBeVisible();
});

test("the readiness check starts from the menu and shows what is missing", async ({
  page,
}) => {
  const composer = await openComposer(page);
  await page.keyboard.type("検索を速くする");

  await chooseFromMenu(page, "不足を確かめる");

  await expect(composer.getByText(READINESS_MISSING_TEXTS[0])).toBeVisible();
});

test("discarding from the menu closes the composer and empties it", async ({
  page,
}) => {
  const composer = await openComposer(page);
  await page.getByRole("button", { name: "その他の操作" }).press("Enter");
  await expect(page.getByRole("menuitem", { name: "破棄" })).toBeHidden();
  await page.keyboard.press("Escape");
  await titleOf(composer).fill("要らないタスク");

  await chooseFromMenu(page, "破棄");

  await expect(composer).toBeHidden();
  const add = page.getByRole("button", { name: "タスクを追加" });
  await expect(add).toBeFocused();
  await add.press("Enter");
  await expect(titleOf(composer)).toHaveValue("");
});

test("what is written stays when the composer is closed", async ({ page }) => {
  const composer = await openComposer(page);
  await page.keyboard.type("下書きのタイトル");
  await composer.getByRole("button", { name: "閉じる" }).press("Enter");
  await expect(composer).toBeHidden();

  await page.getByRole("button", { name: "タスクを追加" }).press("Enter");

  await expect(titleOf(composer)).toHaveValue("下書きのタイトル");
});

test.describe("sending an empty title", () => {
  test.use({
    allowedErrors: {
      patterns: [{ text: /status of 400/, url: /\/api\/work-items$/ }],
    },
  });

  test("tells that the title is required and moves to it", async ({ page }) => {
    const composer = await openComposer(page);
    await descriptionOf(composer).press("Control+Enter");

    await expect(composer.getByText("入力してください。")).toBeVisible();
    await expect(titleOf(composer)).toBeFocused();
    await expect(titleOf(composer)).toHaveAttribute("aria-invalid", "true");
  });
});

test("the chips sit right above the keyboard, and the list never shows behind it", async ({
  page,
}) => {
  const composer = await openComposer(page);

  await raiseKeyboard(page);

  await expect
    .poll(async () => {
      const chips = await composer
        .getByRole("button", { name: /^種別/ })
        .boundingBox();
      const bottom = (chips?.y ?? 0) + (chips?.height ?? 0);
      return PHONE.height - KEYBOARD_HEIGHT - bottom;
    })
    .toBeLessThan(16);
  expect(await coversBehindKeyboard(composer)).toBe(true);
});

test("a dialog that fills the phone covers what is behind the keyboard too", async ({
  page,
}) => {
  await openScreen(page, "/menu", "メニュー");
  await page.getByRole("button", { name: "プロダクトを追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "プロダクトを追加" });
  await expect(dialog.getByRole("textbox").first()).toBeFocused();

  await raiseKeyboard(page);

  await expect
    .poll(async () => {
      const add = await dialog
        .getByRole("button", { name: /^追加/ })
        .boundingBox();
      return (add?.y ?? PHONE.height) + (add?.height ?? 0);
    })
    .toBeLessThanOrEqual(PHONE.height - KEYBOARD_HEIGHT);
  expect(await coversBehindKeyboard(dialog)).toBe(true);
});

test("nothing runs over the sides on the narrowest phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const composer = await openComposer(page);
  await page.keyboard.type(
    "長い題は折り返して、終わりまで読めるようにする_01234567890123456789012345678901234567890123456789",
  );
  const box = await composer.boundingBox();
  const title = await titleOf(composer).boundingBox();
  const save = await composer
    .getByRole("button", { name: "追加", exact: true })
    .boundingBox();

  expect(box).toEqual({ x: 0, y: 0, width: 320, height: 568 });
  expect(title?.height).toBeGreaterThan(60);
  expect((title?.x ?? 0) + (title?.width ?? 0)).toBeLessThanOrEqual(320);
  expect((save?.x ?? 0) + (save?.width ?? 0)).toBeLessThanOrEqual(320);
});

test.describe("editing", () => {
  test("the composer shows what is saved, and says why the product cannot be changed", async ({
    page,
  }) => {
    await openScreen(page, showcasePath("/items/:review"), /./);
    const heading = await page.getByRole("heading", { level: 1 }).textContent();
    await chooseFromMenu(page, "編集");
    const composer = page.getByRole("dialog", { name: "タスクを編集" });
    await expect(titleOf(composer)).toHaveValue(heading ?? "");

    await composer
      .getByRole("button", { name: /^プロダクト: / })
      .press("Enter");

    const sheet = page.getByRole("dialog", { name: "プロダクト" });
    await expect(
      sheet.getByText(/の間はプロダクトとリポジトリを変えられません。$/),
    ).toBeVisible();
    await expect(sheet.getByRole("radio").first()).toBeDisabled();
  });
});
