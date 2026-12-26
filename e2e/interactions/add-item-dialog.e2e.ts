/**
 * 作業項目の追加のダイアログの、キーボードの操作と、送らない入力の扱いと、画像の欄と、足す前の確かめの答えを確かめる。
 *
 * 追加は送らない。サーバーの状態を変えないので、共有のサーバーで流せる。
 * 決まりの SSOT は docs/ui/principles.md の「ダイアログ」と「下書きと破棄」にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Locator, Page } from "@playwright/test";
import { READINESS_MISSING_TEXTS } from "@tools/fakes/fake-claude";

import { chooseFiles, pngFile, sendFiles } from "./image-input";
import { openScreen } from "./screen";

test.beforeEach(async ({ page }) => {
  await openScreen(page, "/attention", "作業項目");
});

test("Tab stays inside the dialog and Escape returns focus to the button", async ({
  page,
}) => {
  const trigger = page.getByRole("button", { name: "項目を追加" });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toBeFocused();

  // 欄の数より多く押して、一周しても、外へ出ないことを確かめる。
  for (let presses = 0; presses < 20; presses++) {
    await page.keyboard.press("Tab");
    await expect(dialog.locator(":focus")).toHaveCount(1);
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test.describe("sending an empty title", () => {
  // サーバーが、空のタイトルを 400 で断る。ブラウザが、その応答を console.error に出す。
  // 許すのは、追加の API への 400 だけである。ほかの要求の 400 は、失敗にする。
  test.use({
    allowedErrors: {
      patterns: [{ text: /status of 400/, url: /\/api\/work-items$/ }],
    },
  });

  test("shows the required message and keeps the dialog open", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "項目を追加" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "作業項目を追加" });

    await dialog.getByRole("button", { name: "追加", exact: true }).click();

    await expect(dialog.getByText("入力してください。")).toBeVisible();
    await expect(
      dialog.getByRole("textbox", { name: "タイトル" }),
    ).toHaveAttribute("aria-invalid", "true");
  });
});

test("a typed title is kept as a draft after the dialog is closed and the page reloaded", async ({
  page,
}) => {
  const trigger = page.getByRole("button", { name: "項目を追加" });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await dialog
    .getByRole("textbox", { name: "タイトル" })
    .fill("下書きのタイトル");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  // 再読み込みを挟み、メモリではなく、localStorage から戻ることを確かめる。
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: "作業項目" }),
  ).toBeVisible();

  await trigger.press("Enter");

  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toHaveValue(
    "下書きのタイトル",
  );
});

// 確かめは、項目を保存しない。確かめの答えは、偽の claude が作る。
test("the readiness check shows what the fake claude found missing", async ({
  page,
}) => {
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  await dialog
    .getByRole("textbox", { name: "タイトル" })
    .fill("検索を速くする");

  await dialog.getByRole("button", { name: "不足を確かめる" }).click();

  await expect(dialog.getByText(READINESS_MISSING_TEXTS[0])).toBeVisible();
});

test("the factory chooses the flow until a document is picked", async ({
  page,
}) => {
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });
  const factory = dialog.getByRole("checkbox", {
    name: "ファクトリーに任せる",
  });
  const requirements = dialog.getByRole("checkbox", { name: "要件を決める" });
  await expect(factory).toBeChecked();
  await expect(factory).toHaveAccessibleDescription("着手の前に選びます");

  await requirements.press("Space");
  await expect(requirements).toBeChecked();
  await expect(factory).not.toBeChecked();

  // 入れ直すと、選びは空で見え、切ると、切る前の選びに戻る。
  await factory.press("Space");
  await expect(requirements).not.toBeChecked();
  await factory.press("Space");
  await expect(requirements).toBeChecked();
});

test("the dialog hides the choice of the factory for an investigation", async ({
  page,
}) => {
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を追加" });

  await dialog.getByRole("radio", { name: "調査" }).click();

  await expect(
    dialog.getByRole("checkbox", { name: "ファクトリーに任せる" }),
  ).toBeHidden();
});

// 追加のダイアログを開く。
async function openDialog(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "項目を追加" }).press("Enter");
  return page.getByRole("dialog", { name: "作業項目を追加" });
}

test("images are attached by choosing, pasting and dropping, and removed from the keyboard", async ({
  page,
}) => {
  const dialog = await openDialog(page);
  const images = dialog.getByRole("img", { name: /^画像\d$/ });

  await chooseFiles(page, [pngFile("a.png")]);
  await expect(images).toHaveCount(1);
  const title = dialog.getByRole("textbox", { name: "タイトル" });
  expect(await sendFiles(title, "paste", [pngFile("image.png")])).toBe(true);
  await expect(images).toHaveCount(2);
  // ダイアログの外に落としても、ブラウザにファイルを開かせない。
  expect(
    await sendFiles(page.locator("body"), "drop", [pngFile("c.png")]),
  ).toBe(true);
  await expect(images).toHaveCount(3);

  // 外すと、次の画像の「外す」へ、なければ付けるボタンへ移る。
  await dialog.getByRole("button", { name: "画像2を外す" }).press("Enter");
  await expect(images).toHaveCount(2);
  const second = dialog.getByRole("button", { name: "画像2を外す" });
  await expect(second).toBeFocused();
  await second.press("Enter");
  await expect(images).toHaveCount(1);
  await expect(
    dialog.getByRole("button", { name: "画像を付ける" }),
  ).toBeFocused();
});

test("pasting text that comes with its picture stays a text paste", async ({
  page,
}) => {
  const dialog = await openDialog(page);
  const title = dialog.getByRole("textbox", { name: "タイトル" });

  expect(
    await sendFiles(title, "paste", [pngFile("image.png")], "売上\t120"),
  ).toBe(false);

  await expect(dialog.getByRole("img")).toHaveCount(0);
});

test("an attached image cannot be dragged, so it is not dropped back as a file", async ({
  page,
}) => {
  const dialog = await openDialog(page);
  const image = dialog.getByRole("img", { name: "画像1" });
  await chooseFiles(page, [pngFile("a.png")]);
  await page.evaluate(() => {
    for (const type of ["mousedown", "dragstart"]) {
      window.addEventListener(type, () => {
        document.body.classList.add(`saw-${type}`);
      });
    }
  });

  await image.hover();
  await page.mouse.down();
  // 少しずつ動かさないと、ブラウザがドラッグを始めない。
  await page.mouse.move(0, 0, { steps: 10 });
  await page.mouse.up();

  await expect(page.locator("body")).toContainClass("saw-mousedown");
  await expect(page.locator("body")).not.toContainClass("saw-dragstart");
});

test("a pasted image is brought into view on a small screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 500 });
  const dialog = await openDialog(page);
  const title = dialog.getByRole("textbox", { name: "タイトル" });
  await expect(
    dialog.getByRole("button", { name: "画像を付ける" }),
  ).not.toBeInViewport();

  await sendFiles(title, "paste", [pngFile("image.png")]);

  await expect(dialog.getByRole("img", { name: "画像1" })).toBeInViewport({
    ratio: 1,
  });
});

test("each refused image is named with its reason, and the rest stays", async ({
  page,
}) => {
  // 狭く低い画面では、断りの行が本文の見える範囲の外にできる。
  await page.setViewportSize({ width: 390, height: 600 });
  const dialog = await openDialog(page);
  const title = dialog.getByRole("textbox", { name: "タイトル" });
  await title.fill("画面の崩れを直す");
  const alert = dialog
    .getByRole("alert")
    .filter({ hasText: "付けられません。" });

  await chooseFiles(page, [
    pngFile("a.png"),
    // 名前と形式の名乗りは PNG でも、中身で見分ける。
    { ...pngFile("設計の図.png"), buffer: Buffer.from("<svg/>") },
    {
      ...pngFile("大きい.png"),
      buffer: Buffer.concat([
        pngFile("").buffer,
        Buffer.alloc(5 * 1024 * 1024),
      ]),
    },
    ...["b", "c", "d", "e", "f"].map((name) => pngFile(`${name}.png`)),
  ]);

  await expect(alert.getByRole("listitem")).toHaveText([
    "設計の図.png: PNG、JPEG、GIF、WebP のどれでもないため、付けられません。",
    "大きい.png: 5 MB を超えているため、付けられません。",
    "f.png: 5枚を超えるため、付けられません。",
  ]);
  await expect(alert.getByRole("listitem").last()).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("img", { name: /^画像\d$/ })).toHaveCount(5);
  await expect(title).toHaveValue("画面の崩れを直す");
});

test("images stay while the page is open, and their loss on a reload is told", async ({
  page,
}) => {
  const dialog = await openDialog(page);
  await chooseFiles(page, [pngFile("a.png"), pngFile("b.png")]);
  const images = dialog.getByRole("img", { name: /^画像\d$/ });
  await expect(images).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await openDialog(page);
  await expect(images).toHaveCount(2);

  await page.reload();
  await openDialog(page);
  const lost = dialog.getByText(
    "付けていた画像2枚は、ページを読み込み直したため消えました。もう一度付けてください。",
  );
  await expect(lost).toBeVisible();
  await expect(images).toHaveCount(0);

  await chooseFiles(page, [pngFile("a.png")]);
  await expect(lost).toBeHidden();
  // 文が空でも、画像があれば捨てられる。捨てた画像は、消えたとは言わない。
  await dialog.getByRole("button", { name: "破棄" }).press("Enter");
  await expect(dialog).toBeHidden();
  await page.reload();
  await openDialog(page);
  await expect(
    dialog.getByRole("button", { name: "画像を付ける" }),
  ).toBeVisible();
  await expect(images).toHaveCount(0);
  await expect(dialog.getByText(/付けていた画像/)).toHaveCount(0);
});

test("the readiness check is told only how many images there are", async ({
  page,
}) => {
  const dialog = await openDialog(page);
  await dialog.getByRole("textbox", { name: "タイトル" }).fill("崩れを直す");
  await chooseFiles(page, [pngFile("a.png"), pngFile("b.png")]);
  await expect(dialog.getByRole("img", { name: "画像2" })).toBeVisible();
  const sent = page.waitForRequest(/\/api\/work-items\/readiness$/);

  await dialog.getByRole("button", { name: "不足を確かめる" }).click();

  expect((await sent).postDataJSON()).toMatchObject({ imageCount: 2 });
  await expect(dialog.getByText(READINESS_MISSING_TEXTS[0])).toBeVisible();
});
