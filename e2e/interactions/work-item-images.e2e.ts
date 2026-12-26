/**
 * 詳細の画像を、キーボードだけで広げ、閉じ、外せることを確かめる。
 * 読めなかったときに、キーボードで読み直せることと、外せることも確かめる。
 * 編集のダイアログの確かめに、付いている画像の枚数が渡ることも確かめる。
 *
 * 画像は鍵付きの API から読み、フォーカスは閉じる動きの後に戻る。どちらも、本物のブラウザでしか確かめられない。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";
import { IMAGES_TITLE } from "@tools/showcase/item-images";

import { openScreen } from "./screen";

const IMAGE_API = /\/api\/work-items\/[^/]+\/images\/[^/]+$/;

const openItem = (page: Page) =>
  openScreen(page, showcasePath("/items/:with-images"), IMAGES_TITLE);
const thumbnail = (page: Page, name: string) =>
  page.getByRole("button", { name: `${name}を大きく見る` });

// 最初の画像を外す要求と、その後の読み直しに、ここで答える。見本は、ほかのテストと共有しているため。
// 返す値の `dialogs` は、外す要求が来た時に開いていたダイアログの数。来る前は null。
async function answerRemovalOfFirst(page: Page) {
  const removal: { dialogs: number | null } = { dialogs: null };
  await page.route(IMAGE_API, async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    removal.dialogs = await page
      .locator("[role=dialog], [role=alertdialog]")
      .count();
    await route.fulfill({ status: 204 });
  });
  await page.route(/\/api\/work-items\/[^/]+$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json:
        removal.dialogs === null
          ? body
          : { ...body, images: body.images.slice(1) },
    });
  });
  return removal;
}

test("an image opens large and closes back to where it was, from the keyboard", async ({
  page,
}) => {
  await openItem(page);

  await thumbnail(page, "画像2").press("Enter");
  const large = page.getByRole("dialog", { name: "画像2" });
  await expect(large.getByRole("img", { name: "画像2" })).toBeVisible();
  await page.keyboard.press("Escape");

  await expect(large).toHaveCount(0);
  await expect(thumbnail(page, "画像2")).toBeFocused();
});

test("an image is removed only after the confirmation, from the keyboard", async ({
  page,
}) => {
  const removal = await answerRemovalOfFirst(page);
  await openItem(page);

  await thumbnail(page, "画像1").press("Enter");
  await page.getByRole("button", { name: "この画像を外す" }).press("Enter");
  const confirm = page.getByRole("alertdialog", {
    name: "画像1を外しますか？",
  });
  await expect(confirm).toBeVisible();
  await expect(
    confirm.getByRole("button", { name: "キャンセル" }),
  ).toBeFocused();

  // やめると、広げた画像へ戻る。
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "画像1" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "この画像を外す" }),
  ).toBeFocused();
  expect(removal.dialogs).toBeNull();

  await page.getByRole("button", { name: "この画像を外す" }).press("Enter");
  await confirm.getByRole("button", { name: "外す" }).press("Enter");

  // 閉じる途中と、閉じて外れるまでの間も、下の並びとフォーカスの確かめに通るので、先に要求を待つ。
  await expect.poll(() => removal.dialogs).not.toBeNull();
  await expect(thumbnail(page, "画像2")).toHaveCount(0);
  await expect(thumbnail(page, "画像1")).toBeFocused();
  // 閉じる動きの途中で画像ごと消えないよう、閉じ終えてから外す。
  expect(removal.dialogs).toBe(0);
});

test("the readiness check from the edit dialog is told how many images the item has", async ({
  page,
}) => {
  await openItem(page);
  await page.getByRole("button", { name: "編集" }).press("Enter");
  const sent = page.waitForRequest(/\/api\/work-items\/readiness$/);

  await page
    .getByRole("dialog", { name: "作業項目を編集" })
    .getByRole("button", { name: "不足を確かめる" })
    .press("Enter");

  expect((await sent).postDataJSON()).toMatchObject({ imageCount: 2 });
});

test("a small image is not stretched when it opens large", async ({ page }) => {
  await openItem(page);

  await thumbnail(page, "画像1").press("Enter");
  const image = page
    .getByRole("dialog", { name: "画像1" })
    .getByRole("img", { name: "画像1" });
  await expect(image).toBeVisible();

  const [shown, natural] = await image.evaluate((node: HTMLImageElement) => [
    node.clientWidth,
    node.naturalWidth,
  ]);
  expect(shown).toBe(natural);
});

test("the remove button does nothing once the large image starts to close", async ({
  page,
}) => {
  await openItem(page);
  await thumbnail(page, "画像1").press("Enter");
  const large = page.getByRole("dialog", { name: "画像1" });
  const remove = large.getByRole("button", { name: "この画像を外す" });
  await expect(remove).toBeVisible();

  // 閉じる動きは短いので、Esc の直後の操作を、ページの中で続けて起こす。
  const pressedWhileClosing = await remove.evaluate(
    async (button: HTMLElement) => {
      button.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      await new Promise(requestAnimationFrame);
      const closing =
        button.closest("[role=dialog]")?.getAttribute("data-state") ===
        "closed";
      button.click();
      return closing;
    },
  );

  expect(pressedWhileClosing).toBe(true);
  await expect(large).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(thumbnail(page, "画像1")).toBeFocused();
});

test.describe("when an image cannot be removed at first", () => {
  test.use({
    allowedErrors: { patterns: [{ text: /ERR_FAILED/, url: IMAGE_API }] },
  });

  test("the toast asks for the removal again", async ({ page }) => {
    let asked = 0;
    await page.route(IMAGE_API, async (route) => {
      if (route.request().method() !== "DELETE") return route.fallback();
      asked += 1;
      // 2回目は、見本を変えずに、外せたことだけを答える。
      await (asked === 1 ? route.abort() : route.fulfill({ status: 204 }));
    });
    await openItem(page);

    await thumbnail(page, "画像1").press("Enter");
    await page.getByRole("button", { name: "この画像を外す" }).press("Enter");
    await page
      .getByRole("button", { name: "外す", exact: true })
      .press("Enter");
    await page.getByRole("button", { name: "もう一度試す" }).press("Enter");

    await expect.poll(() => asked).toBe(2);
  });
});

test.describe("when an image cannot be read at first", () => {
  test.use({
    allowedErrors: { patterns: [{ text: /ERR_FAILED/, url: IMAGE_API }] },
  });

  test("reloading from the keyboard shows the image and moves the focus to it", async ({
    page,
  }) => {
    await page.route(IMAGE_API, (route) => route.abort(), { times: 1 });
    await openItem(page);
    const failure = page.getByText(/^画像\dを読み込めませんでした$/);
    await expect(failure).toBeVisible();

    await page.getByRole("button", { name: "再読み込み" }).press("Enter");

    await expect(failure).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /を大きく見る$/ }),
    ).toHaveCount(2);
    await expect(
      page
        .locator(":focus")
        .and(page.getByRole("button", { name: /を大きく見る$/ })),
    ).toBeVisible();
  });

  test("the image is removed from the keyboard after the confirmation", async ({
    page,
  }) => {
    const removal = await answerRemovalOfFirst(page);
    // 最初に読みに来た画像(画像1)だけを、いつも読めないことにする。
    let broken = "";
    await page.route(IMAGE_API, async (route) => {
      const url = route.request().url();
      if (route.request().method() === "GET" && broken === "") broken = url;
      return route.request().method() === "GET" && url === broken
        ? route.abort()
        : route.fallback();
    });
    await openItem(page);
    const failure = page.getByText("画像1を読み込めませんでした");
    const remove = page.getByRole("button", { name: "この画像を外す" });
    await expect(remove).toHaveAccessibleDescription(
      "画像1を読み込めませんでした",
    );
    const confirm = page.getByRole("alertdialog", {
      name: "画像1を外しますか？",
    });

    // やめると、押したボタンへ戻る。
    await remove.press("Enter");
    await expect(
      confirm.getByRole("button", { name: "キャンセル" }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(remove).toBeFocused();
    expect(removal.dialogs).toBeNull();

    await remove.press("Enter");
    await confirm.getByRole("button", { name: "外す" }).press("Enter");

    await expect.poll(() => removal.dialogs).toBe(0);
    await expect(failure).toHaveCount(0);
    await expect(thumbnail(page, "画像1")).toBeFocused();
  });
});
