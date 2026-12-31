/**
 * スマホの幅で、画面いっぱいの面を下へ払うと、閉じることを確かめる。閉じるかの境目は、pull-down.small.test.ts にある。
 *
 * サーバーの状態は変えないので、ダイアログは送らずに閉じる。
 * 決まりの SSOT は docs/ui/principles.md の「画面いっぱいの面」にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";
import { stableId } from "@tools/showcase/context";

import { drawFinger } from "./finger";
import { openScreen } from "./screen";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const X = 200;
const TOP = { x: X, y: 30 };
const MIDDLE = { x: X, y: 360 };
const BOTTOM = { x: X, y: 700 };

const dialog = (page: Page) => page.getByRole("dialog");
const addButton = (page: Page) =>
  page.getByRole("button", { name: "タスクを追加" });
const title = (page: Page) =>
  dialog(page).getByRole("textbox", { name: "タイトル" });
const description = (page: Page) =>
  dialog(page).getByRole("textbox", { name: "説明" });

// 面の上端の位置。下へ引いた分だけ増える。
const topOf = async (page: Page) => (await dialog(page).boundingBox())?.y ?? -1;

// 開く動きが終わり、面が画面を覆うまで待つ。
const expectFilled = (page: Page) => expect.poll(() => topOf(page)).toBe(0);

async function openAdd(page: Page): Promise<void> {
  await openScreen(page, "/", "タスク");
  await addButton(page).tap();
  await expectFilled(page);
}

for (const [name, open] of [
  ["the dialog to add a task", (page: Page) => addButton(page)],
  [
    "the assistant",
    (page: Page) => page.getByRole("button", { name: "アシスタント" }),
  ],
] as const) {
  for (const [place, from] of [
    ["its text", MIDDLE],
    ["its top bar", TOP],
  ] as const) {
    test(`pulling ${place} down closes ${name}, and the focus returns`, async ({
      page,
    }) => {
      await openScreen(page, "/", "タスク");
      await open(page).tap();
      await expectFilled(page);

      await drawFinger(page, from, BOTTOM);

      await expect(dialog(page)).toHaveCount(0);
      await expect(open(page)).toBeFocused();
    });
  }
}

test("the dialog follows the finger, and returns when it is let go early", async ({
  page,
}) => {
  await openAdd(page);

  await drawFinger(page, MIDDLE, { x: X, y: 480 }, 16, async () => {
    await expect.poll(() => topOf(page)).toBeGreaterThan(100);
  });

  await expectFilled(page);
});

test("what was written is still there after pulling the dialog down", async ({
  page,
}) => {
  await openAdd(page);
  await title(page).fill("検索の結果を新しい順に並べる");
  await drawFinger(page, MIDDLE, BOTTOM);
  await expect(dialog(page)).toHaveCount(0);

  await addButton(page).tap();

  await expect(title(page)).toHaveValue("検索の結果を新しい順に並べる");
});

test("a closed dialog leaves nothing to go back over", async ({ page }) => {
  await openScreen(page, "/proposals", "提案");
  await page
    .getByRole("navigation", { name: "メイン" })
    .getByRole("link", { name: "タスク" })
    .click();
  await addButton(page).tap();
  await expectFilled(page);
  await drawFinger(page, MIDDLE, BOTTOM);
  await expect(dialog(page)).toHaveCount(0);

  await page.goBack();

  await expect(
    page.getByRole("heading", { level: 1, name: "提案" }),
  ).toBeVisible();
});

test("with reduced motion, pulling down still closes the dialog", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openAdd(page);

  await drawFinger(page, MIDDLE, BOTTOM);

  await expect(dialog(page)).toHaveCount(0);
});

test("a text scrolled halfway scrolls back instead of closing", async ({
  page,
}) => {
  await openAdd(page);
  await description(page).fill("1行の説明\n".repeat(80));
  const scrolled = () =>
    dialog(page).evaluate((pane) =>
      Math.max(...[...pane.querySelectorAll("*")].map((el) => el.scrollTop)),
    );
  await expect.poll(scrolled).toBeGreaterThan(600);
  const before = await scrolled();

  await drawFinger(page, MIDDLE, BOTTOM, 16, async () => {
    expect(await topOf(page)).toBe(0);
  });

  await expect.poll(scrolled).toBeLessThan(before);
  await expect(dialog(page)).toBeVisible();
});

test("a finger on a selected text does not move the dialog", async ({
  page,
}) => {
  await openAdd(page);
  await title(page).fill("検索の結果を新しい順に並べる");
  await title(page).selectText();
  const box = await title(page).boundingBox();
  if (box === null) throw new Error("no title");

  await drawFinger(page, { x: X, y: box.y + 10 }, BOTTOM, 16, async () => {
    expect(await topOf(page)).toBe(0);
  });

  await expect(dialog(page)).toBeVisible();
});

test("a dialog that would lose what was written gives way a little, and stays", async ({
  page,
}) => {
  await openScreen(page, "/menu", "メニュー");
  await page.getByRole("button", { name: "プロダクトを追加" }).tap();
  const name = dialog(page).getByRole("textbox", { name: "名前" });
  await expectFilled(page);
  await name.fill("在庫の管理");

  await drawFinger(page, MIDDLE, BOTTOM, 16, async () => {
    await expect.poll(() => topOf(page)).toBeGreaterThan(20);
  });

  await expectFilled(page);
  await expect(name).toHaveValue("在庫の管理");

  await name.fill("");
  await drawFinger(page, MIDDLE, BOTTOM);
  await expect(dialog(page)).toHaveCount(0);
});

test("a task made from a proposal stays only once its text is rewritten", async ({
  page,
}) => {
  await openScreen(page, "/proposals/2", /./);
  const make = page.getByRole("button", { name: "タスクにする" });
  await make.tap();
  await expectFilled(page);
  await drawFinger(page, TOP, BOTTOM);
  await expect(dialog(page)).toHaveCount(0);

  await make.tap();
  await expectFilled(page);
  await title(page).fill("別の題");
  await drawFinger(page, TOP, BOTTOM);

  await expectFilled(page);
  await expect(title(page)).toHaveValue("別の題");
});

test("a dialog that cannot be closed while it saves comes back up", async ({
  page,
}) => {
  // 作っている途中のままにし、最後に偽の答えを返す。返さないと、ページを閉じるときにサーバーへ届き、見本のプロダクトが変わる。
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(/\/extension\/repository$/, async (route) => {
    await held;
    await route.fulfill({
      status: 201,
      json: { fullName: "acme/store-extension", templatePushed: true },
    });
  });
  const store = stableId("product", "store");
  await openScreen(page, `/products/${store}/settings`, /ストア/);
  await page.getByRole("button", { name: "新しく作る" }).tap();
  await expectFilled(page);
  await dialog(page).getByRole("button", { name: "GitHub に作成" }).tap();
  await expect(
    dialog(page).getByRole("button", { name: "作成中" }),
  ).toBeVisible();

  await drawFinger(page, MIDDLE, BOTTOM, 16, async () => {
    await expect.poll(() => topOf(page)).toBeGreaterThan(200);
  });

  await expectFilled(page);

  answer();
  await expect(dialog(page)).toHaveCount(0);
});

test("a dialog that grows wide while it is pulled goes back, with all its corners alike", async ({
  page,
}) => {
  await openAdd(page);
  const shape = () =>
    dialog(page).evaluate((pane) => {
      const style = getComputedStyle(pane);
      return {
        moved: style.transform !== "none",
        alike: style.borderTopLeftRadius === style.borderBottomLeftRadius,
      };
    });

  await drawFinger(page, MIDDLE, { x: X, y: 480 }, 16, async () => {
    await expect.poll(shape).toEqual({ moved: true, alike: false });
    await page.setViewportSize({ width: 1024, height: 844 });
  });

  await expect.poll(shape).toEqual({ moved: false, alike: true });
});

test("on a wide screen, a finger does not pull the dialog", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 844 });
  await openScreen(page, "/", "タスク");
  await addButton(page).tap();
  await expect(title(page)).toBeFocused();
  const settled = () =>
    dialog(page).evaluate((el) => el.getAnimations().length);
  await expect.poll(settled).toBe(0);

  await drawFinger(page, { x: 500, y: 200 }, { x: 500, y: 700 });

  await expect(dialog(page)).toBeVisible();
});
