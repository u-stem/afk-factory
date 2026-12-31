/**
 * 状況のタブで、実装した画面の画像と設計のモックアップを、キーボードだけで見比べられることを確かめる。
 * 片方を読めないとき、モックアップが残っていないとき、撮れなかったときの出方と、幅 390 の画面に収まることも確かめる。
 *
 * 画像は鍵付きの API から読み、フォーカスと枠の中の動きはブラウザが決める。どちらも、本物のブラウザでしか確かめられない。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Locator, Page } from "@playwright/test";
import { RECORDED_TITLE } from "@tools/showcase/recordings";
import {
  SCREENED_ORPHAN_TITLE,
  SCREENED_TITLE,
} from "@tools/showcase/screenshots";

import { openScreen } from "./screen";

const IMAGE_API =
  /\/api\/work-items\/[^/]+\/runs\/[^/]+\/screenshots\/\d+\/(?:wide|narrow)$/;
const MOCKUP_API =
  /\/api\/work-items\/[^/]+\/runs\/[^/]+\/screenshots\/mockup$/;

const MOCKUP_HEADING = "注文の履歴を、名前で絞り込む";

const openScreened = (page: Page) =>
  openScreen(page, showcasePath("/items/:screened/runs"), SCREENED_TITLE);

const imageOf = (scope: Page | Locator, name: string) =>
  scope.getByRole("region", { name });

const mockupOf = (scope: Page | Locator, name: string) =>
  scope
    .frameLocator(`iframe[title="${name}"]`)
    .getByRole("heading", { name: MOCKUP_HEADING });

// 画像を読み終え、描けるまで待つ。描けた幅を返す。
async function drawnWidth(image: Locator): Promise<number> {
  const picture = image.getByRole("img");
  await expect
    .poll(() => picture.evaluate((node: HTMLImageElement) => node.naturalWidth))
    .toBeGreaterThan(0);
  return picture.evaluate((node: HTMLImageElement) => node.naturalWidth);
}

// 矢印キーで隣を選ぶ。ラジオの部品は、キーが押されている間にフォーカスが移ったときだけ選ぶので、移ってから離す。
async function chooseWith(
  page: Page,
  key: string,
  name: string,
): Promise<void> {
  await page.keyboard.down(key);
  await expect(page.getByRole("radio", { name })).toBeChecked();
  await page.keyboard.up(key);
}

test("the screens are compared and enlarged from the keyboard alone", async ({
  page,
}) => {
  await openScreened(page);
  await expect(page.getByText("実装した画面 · 7777777")).toBeVisible();
  await expect(mockupOf(page, "承認したモックアップ")).toBeVisible();
  expect(await drawnWidth(imageOf(page, "注文の履歴（広い幅）"))).toBe(1280);

  await page.getByRole("radio", { name: "注文の履歴" }).focus();
  await chooseWith(page, "ArrowDown", "注文の詳細");
  expect(await drawnWidth(imageOf(page, "注文の詳細（広い幅）"))).toBe(1280);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("radio", { name: "広い幅" })).toBeFocused();
  await chooseWith(page, "ArrowRight", "狭い幅");
  expect(await drawnWidth(imageOf(page, "注文の詳細（狭い幅）"))).toBe(375);
  await chooseWith(page, "ArrowLeft", "広い幅");

  const enlarge = page.getByRole("button", { name: "大きく見比べる" });
  await enlarge.press("Enter");
  const dialog = page.getByRole("dialog", { name: "実装した画面" });
  await expect(mockupOf(dialog, "承認したモックアップ")).toBeVisible();
  const image = imageOf(dialog, "注文の詳細（広い幅）");
  await drawnWidth(image);
  // 原寸なので、枠より広い。
  expect(
    await image.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeGreaterThan(0);
  await expect(async () => {
    await page.keyboard.press("Tab");
    await expect(image).toBeFocused({ timeout: 100 });
  }).toPass();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => image.evaluate((node) => node.scrollLeft))
    .toBeGreaterThan(0);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(enlarge).toBeFocused();
});

test("an attempt tells the missing image, the reason, and that nobody approved the mockup", async ({
  page,
}) => {
  await openScreened(page);
  await page.getByRole("button", { name: /^3回目/ }).press("Enter");
  await expect(page.getByText("承認したモックアップ")).toHaveCount(0);

  await page.getByRole("button", { name: /^2回目/ }).press("Enter");
  await expect(
    page.getByText(
      "4枚のうち1枚を撮れませんでした。撮影のコマンドが失敗したためです。",
    ),
  ).toBeVisible();
  await expect(mockupOf(page, "モックアップ（人は未承認）")).toBeVisible();
  await expect(page.getByText("承認したモックアップ")).toHaveCount(0);
  await drawnWidth(imageOf(page, "注文の履歴（広い幅）"));
  await page.getByRole("radio", { name: "注文の詳細" }).press("Space");
  await page.getByRole("radio", { name: "狭い幅" }).press("Space");
  await expect(page.getByText("この画像は撮れていません。")).toBeVisible();

  await page.getByRole("button", { name: /^1回目/ }).press("Enter");
  await expect(
    page.getByText(
      "撮影のコマンドが失敗したため画面の画像を残せませんでした。",
    ),
  ).toBeVisible();
});

test("a sub-item is compared with the mockup of its parent", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:awaiting-children-child-2/runs"),
    "商品の詳細に、レビューの一覧を出す",
  );

  await expect(
    page.getByText("親のタスク全体のモックアップです。"),
  ).toBeVisible();
  await expect(mockupOf(page, "承認したモックアップ")).toBeVisible();
  await drawnWidth(imageOf(page, "注文の履歴（広い幅）"));
  // 画面が1つだけなので、画面は選ばせない。
  await expect(page.getByRole("radiogroup", { name: "幅" })).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: "画面" })).toHaveCount(0);
});

test("a mockup that is gone leaves the image, and offers no reload", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:screened-orphan/runs"),
    SCREENED_ORPHAN_TITLE,
  );

  await expect(page.getByText("モックアップは残っていません。")).toBeVisible();
  await drawnWidth(imageOf(page, "注文の履歴（広い幅）"));
  await expect(page.getByRole("button", { name: "再読み込み" })).toHaveCount(0);
});

test("an attempt without a record of the screens shows nothing about them", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:recorded/runs"), RECORDED_TITLE);

  await expect(page.getByLabel("2回目の操作の録画")).toBeVisible();
  await expect(page.getByText(/実装した画面|撮影/)).toHaveCount(0);
});

test.describe("when one side cannot be read at first", () => {
  test.use({
    allowedErrors: {
      patterns: [
        { text: /ERR_FAILED/, url: IMAGE_API },
        { text: /ERR_FAILED/, url: MOCKUP_API },
      ],
    },
  });

  test("the mockup stays, and reloading the image moves the focus to it", async ({
    page,
  }) => {
    await page.route(IMAGE_API, (route) => route.abort(), { times: 1 });
    await openScreened(page);
    const failure = page.getByText("画像を読み込めませんでした");
    await expect(failure).toBeVisible();
    await expect(mockupOf(page, "承認したモックアップ")).toBeVisible();

    await page.getByRole("button", { name: "再読み込み" }).press("Enter");

    const image = imageOf(page, "注文の履歴（広い幅）");
    await expect(image).toBeFocused();
    await drawnWidth(image);
    await expect(failure).toHaveCount(0);
  });

  test("the image stays, and reloading the mockup moves the focus to it", async ({
    page,
  }) => {
    await page.route(MOCKUP_API, (route) => route.abort(), { times: 1 });
    await openScreened(page);
    const failure = page.getByText("モックアップを読み込めませんでした");
    await expect(failure).toBeVisible();
    await drawnWidth(imageOf(page, "注文の履歴（広い幅）"));

    await page.getByRole("button", { name: "再読み込み" }).press("Enter");

    await expect(mockupOf(page, "承認したモックアップ")).toBeVisible();
    await expect(
      page.locator('iframe[title="承認したモックアップ"]'),
    ).toBeFocused();
    await expect(failure).toHaveCount(0);
  });
});

test.describe("on a narrow screen", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("both fit one screen without widening the page, and the large image keeps its size", async ({
    page,
  }) => {
    await openScreened(page);
    const image = imageOf(page, "注文の履歴（広い幅）");
    await drawnWidth(image);
    const mockup = page.locator('iframe[title="承認したモックアップ"]');
    const top = (await mockup.boundingBox())?.y ?? Number.NaN;
    const box = await image.boundingBox();

    expect(
      await page.evaluate(() => {
        const root = document.scrollingElement;
        return root === null ? Number.NaN : root.scrollWidth - root.clientWidth;
      }),
    ).toBe(0);
    expect((box?.x ?? Number.NaN) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
    expect((box?.y ?? Number.NaN) + (box?.height ?? 0) - top).toBeLessThan(844);

    await page.getByRole("button", { name: "大きく見比べる" }).press("Enter");
    const large = imageOf(
      page.getByRole("dialog", { name: "実装した画面" }),
      "注文の履歴（広い幅）",
    );
    await drawnWidth(large);
    expect(
      await large.getByRole("img").evaluate((node) => node.clientWidth),
    ).toBe(1280);
  });
});
