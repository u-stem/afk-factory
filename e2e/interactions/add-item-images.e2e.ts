/**
 * 画像を付けて足したタスクに、付けた画像だけが、付けた順に付くことと、保存に失敗しても、タスクが1つだけできることを確かめる。
 *
 * タスクをサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/principles.md の「画像の欄」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { listItems, readItem } from "@e2e/pipeline/support";
import type { Locator, Page } from "@playwright/test";

import { chooseFiles, pngFile, type TestFile } from "./image-input";
import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

const TITLE = "画面の崩れを直す";
const WITH_IMAGES = /\/api\/work-items\/with-images$/;

// 中身の大きさで見分けられる PNG。終わりの後の余分なバイトは、読まれない。
function sizedPng(extra: number): TestFile {
  const file = pngFile(`${extra}.png`);
  return { ...file, buffer: Buffer.concat([file.buffer, Buffer.alloc(extra)]) };
}

const sizeOf = (file: TestFile) => file.buffer.byteLength;

async function openDialog(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "タスクを追加" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "タスクを追加" });
  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toBeFocused();
  return dialog;
}

const thumbnails = (dialog: Locator) =>
  dialog.getByRole("img", { name: /^画像\d$/ });

// 足したことの知らせ。長い題は切って見せるので、読み上げに伝える文で確かめる。
const noticeOf = (dialog: Locator, title: string) =>
  dialog.getByRole("status").filter({ hasText: `「${title}」を追加しました` });

// タスクごとの、題と、付いている画像の大きさ。
async function savedItems(url: string) {
  const items = await Promise.all(
    (await listItems(url)).map(({ id }) => readItem(url, id)),
  );
  return items.map(({ title, images }) => [
    title,
    images.map(({ byteSize }) => byteSize),
  ]);
}

/**
 * 画像の読み出しを止める。
 *
 * @returns 止めた読み出しを進める関数。
 */
async function holdImageReads(page: Page): Promise<() => Promise<void>> {
  const released = "test:release-image-reads";
  await page.evaluate((name) => {
    const held = new Promise((resolve) => {
      window.addEventListener(name, resolve, { once: true });
    });
    Blob.prototype.arrayBuffer = async function arrayBuffer() {
      await held;
      return new Response(this).arrayBuffer();
    };
  }, released);
  return () =>
    page.evaluate((name) => {
      window.dispatchEvent(new Event(name));
    }, released);
}

/**
 * 画像つきの追加を途中で止めたまま、ダイアログを閉じて開き直す。
 *
 * @returns 開き直したダイアログと、止めた追加を進める関数。
 */
async function reopenWhileSaving(page: Page, url: string, image: TestFile) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(WITH_IMAGES, async (route) => {
    await held;
    await route.continue();
  });
  await openScreen(page, url, "タスク");
  const dialog = await openDialog(page);
  await page.keyboard.type(TITLE);
  await chooseFiles(page, [image]);
  await expect(thumbnails(dialog)).toHaveCount(1);
  await page.keyboard.press("Control+Enter");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await openDialog(page);
  await expect(thumbnails(dialog)).toHaveCount(1);
  return { dialog, release };
}

test("only the images left in the dialog are saved, and adding on starts without them", async ({
  factory,
  page,
}) => {
  const [first, second, third] = [sizedPng(1), sizedPng(2), sizedPng(3)];
  await openScreen(page, factory.url, "タスク");
  const dialog = await openDialog(page);
  await page.keyboard.type(TITLE);
  await chooseFiles(page, [first, second, third]);
  await dialog.getByRole("button", { name: "画像2を外す" }).press("Enter");
  await expect(thumbnails(dialog)).toHaveCount(2);
  await dialog.getByRole("switch", { name: "続けて追加" }).press("Space");

  await page.keyboard.press("Control+Enter");

  await expect(noticeOf(dialog, TITLE)).toBeVisible();
  await expect(thumbnails(dialog)).toHaveCount(0);
  await page.keyboard.type("画像のないタスク");
  await page.keyboard.press("Control+Enter");
  await expect(noticeOf(dialog, "画像のないタスク")).toBeVisible();
  expect(await savedItems(factory.url)).toEqual([
    [TITLE, [sizeOf(first), sizeOf(third)]],
    ["画像のないタスク", []],
  ]);
});

test("saving right after choosing an image waits until the image is read", async ({
  factory,
  page,
}) => {
  const image = sizedPng(1);
  await openScreen(page, factory.url, "タスク");
  const dialog = await openDialog(page);
  await page.keyboard.type(TITLE);
  const release = await holdImageReads(page);
  await chooseFiles(page, [image]);

  await page.keyboard.press("Control+Enter");
  await release();

  await expect(dialog).toBeHidden();
  expect(await savedItems(factory.url)).toEqual([[TITLE, [sizeOf(image)]]]);
});

test("a failed save keeps the images, and trying again adds one item", async ({
  factory,
  page,
}) => {
  const image = sizedPng(1);
  await page.route(WITH_IMAGES, (route) => route.abort(), { times: 1 });
  await openScreen(page, factory.url, "タスク");
  const dialog = await openDialog(page);
  await page.keyboard.type(TITLE);
  await chooseFiles(page, [image]);
  await expect(thumbnails(dialog)).toHaveCount(1);

  await page.keyboard.press("Control+Enter");
  await expect(
    dialog.getByText(
      "サーバーに接続できませんでした。もう一度お試しください。",
    ),
  ).toBeVisible();
  await expect(thumbnails(dialog)).toHaveCount(1);
  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toHaveValue(
    TITLE,
  );
  expect(await listItems(factory.url)).toHaveLength(0);

  await page.keyboard.press("Control+Enter");
  await expect(dialog).toBeHidden();
  expect(await savedItems(factory.url)).toEqual([[TITLE, [sizeOf(image)]]]);
  await openDialog(page);
  await expect(thumbnails(dialog)).toHaveCount(0);
});

test("an image the server refuses is named in the dialog", async ({
  factory,
  page,
}) => {
  await page.route(WITH_IMAGES, (route) =>
    route.fulfill({
      status: 400,
      json: {
        errors: [{ field: "images", index: 1, code: "unsupported_type" }],
      },
    }),
  );
  await openScreen(page, factory.url, "タスク");
  const dialog = await openDialog(page);
  await page.keyboard.type(TITLE);
  await chooseFiles(page, [pngFile("a.png"), pngFile("b.png")]);
  await expect(thumbnails(dialog)).toHaveCount(2);

  await page.keyboard.press("Control+Enter");

  await expect(dialog.getByRole("alert").getByRole("listitem")).toHaveText([
    "b.png: PNG、JPEG、GIF、WebP のどれでもないため、付けられません。",
  ]);
  await expect(
    dialog.getByRole("button", { name: "画像を付ける" }),
  ).toBeFocused();
  await expect(thumbnails(dialog)).toHaveCount(2);
});

test("an item added before the dialog was reopened does not leave its images behind", async ({
  factory,
  page,
}) => {
  const image = sizedPng(1);
  const { dialog, release } = await reopenWhileSaving(page, factory.url, image);

  release();

  await expect(noticeOf(dialog, TITLE)).toBeVisible();
  await expect(thumbnails(dialog)).toHaveCount(0);
  expect(await savedItems(factory.url)).toEqual([[TITLE, [sizeOf(image)]]]);
});

test("an item added after the reopened dialog was closed again does not leave its images behind", async ({
  factory,
  page,
}) => {
  const image = sizedPng(1);
  const { dialog, release } = await reopenWhileSaving(page, factory.url, image);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  release();

  // 足したタスクが一覧に出るまで待つ。先に開くと、開き直したままの場合の確かめになる。
  await expect(page.getByRole("link", { name: TITLE })).toBeVisible();
  await openDialog(page);
  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toHaveValue(
    "",
  );
  await expect(thumbnails(dialog)).toHaveCount(0);
  expect(await savedItems(factory.url)).toEqual([[TITLE, [sizeOf(image)]]]);
});
