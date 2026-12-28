/**
 * 詳細の上の帯が、スクロールしても、同じ中身のまま同じ場所に残ることと、狭い幅で操作を「…」に移すことを確かめる。
 *
 * 帯の上に、流れる本文が透けないことも確かめる。
 * 帯に隠れて困るもの(目次から移った見出し、キーボードで選んだ要素)が、帯の下に入らないことも確かめる。
 * 決まりの SSOT は docs/ui/detail.md の「上の帯」と「状態の操作」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Locator, Page } from "@playwright/test";

import { openScreen } from "./screen";

const LONG_REPORT = "管理画面の一覧が、重くなる箇所を洗い出す";
const IN_REVIEW = "商品の一覧に、在庫の数を出す";

const bar = (page: Page) => page.locator("header:has([data-pins-header])");

async function scrollToEnd(page: Page): Promise<void> {
  await page.evaluate(() =>
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: "instant",
    }),
  );
}

// 開いたときに、本文の領域が下から現れる動きが、終わるのを待つ。
async function waitForArrival(page: Page): Promise<void> {
  await page
    .getByRole("main")
    .evaluate((main) =>
      Promise.all(main.getAnimations().map(({ finished }) => finished)),
    );
}

// 要素の上端が、帯の下端より、どれだけ下にあるか(px)。負なら、帯に隠れている。
async function gapUnderBar(page: Page, target: Locator): Promise<number> {
  const [barBox, box] = await Promise.all([
    bar(page).boundingBox(),
    target.boundingBox(),
  ]);
  if (barBox === null || box === null) return Number.NaN;
  return box.y - (barBox.y + barBox.height);
}

test("the bar keeps what it shows while the page scrolls", async ({ page }) => {
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    LONG_REPORT,
  );
  const opened = await bar(page).innerText();
  const back = bar(page).getByRole("link", { name: "作業項目に戻る" });
  await expect(back).toHaveText("作業項目");

  await scrollToEnd(page);
  await expect(
    page.getByRole("heading", { name: LONG_REPORT, level: 1 }),
  ).not.toBeInViewport();

  await expect(back).toBeInViewport();
  // 遅れて入れ替わるものも見つけられるよう、動きの長さより少し長く待ってから読む。
  await page.waitForTimeout(400);
  expect(await bar(page).innerText()).toBe(opened);
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`a line parts the bar from the text that runs under it (motion: ${reducedMotion})`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion });
    await openScreen(
      page,
      showcasePath("/items/:investigation-long/result"),
      LONG_REPORT,
    );
    const line = () =>
      bar(page).evaluate(
        (header) => getComputedStyle(header, "::after").opacity,
      );
    await expect.poll(line).toBe("0");

    await scrollToEnd(page);
    await expect.poll(line).toBe("1");

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect.poll(line).toBe("0");

    // 帯の上の知らせが流れている間は、見出しがまだ帯に届かないので、引かない。
    const notice = page.getByRole("main").locator('> [role="status"]');
    await notice.evaluate((element) => {
      element.style.height = "120px";
    });
    await page.evaluate(() =>
      window.scrollTo({ top: 100, behavior: "instant" }),
    );
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(100);
    expect(await line()).toBe("0");
  });
}

test("the bar and the side column do not move when the page starts to scroll", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    LONG_REPORT,
  );
  const attributes = page.getByRole("main").locator("dl").first();
  // ファクトリーの知らせは、帯の上にあって、本文と一緒に流れる。知らせのない姿で確かめる。
  await page.addStyleTag({
    content: 'main > [role="status"] { display: none }',
  });
  await waitForArrival(page);
  const tops = async () =>
    Promise.all(
      [bar(page), attributes].map(async (target) =>
        Math.round((await target.boundingBox())?.y ?? Number.NaN),
      ),
    );
  const before = await tops();

  // 本文の領域の上の余白(8px)より少しだけ流す。余白まで流れると、帯が上がってから止まり、がくつく。
  await page.evaluate(() => window.scrollTo({ top: 6, behavior: "instant" }));
  expect(await tops()).toEqual(before);

  // 帯より上の余白と枠の角は、流れた本文を隠す枠(`PinnedFrame`)が、同じ姿に保つ。
  await expect(page.locator("[data-pinned-frame] > *")).toBeVisible();

  // 末尾では、右の欄はページの下端に押されて上がるので、帯だけを見る。
  await scrollToEnd(page);
  expect((await tops())[0]).toBe(before[0]);
});

// 画面の倍率が端数のとき、枠の線と帯の境にすき間ができ、流れる本文が透けることがある。
for (const deviceScaleFactor of [1.8, 2, 2.2]) {
  test.describe(`at ${deviceScaleFactor} pixels per point`, () => {
    // 本文の列の左に、比べる余白が 80px より広く空く幅にする。
    test.use({ deviceScaleFactor, viewport: { width: 1440, height: 900 } });

    test("the text that runs under the bar does not show above it", async ({
      page,
    }) => {
      await openScreen(
        page,
        showcasePath("/items/:investigation-long/result"),
        LONG_REPORT,
      );
      await waitForArrival(page);
      // 移動を伝える最上端の青い線は、開いた後もしばらく残ることがある。消えかけが写ると、絵が変わるので、描かない。
      await page.addStyleTag({
        content: '[role="progressbar"] { display: none }',
      });
      // 帯の上の余白と枠の線を含む、画面の上端。どの倍率でも画素の境に合うよう、5の倍数で切る。
      const topEdge = async (x: number) =>
        (
          await page.screenshot({ clip: { x, y: 0, width: 80, height: 10 } })
        ).toString("base64");
      const margin = 280;
      const texts = [370, 450, 530];
      // 比べる場所が、余白と本文の列に当たっていること。列の位置が変わったら、上の値を直す。
      const column = await page
        .getByRole("heading", { level: 1 })
        .boundingBox();
      expect(column?.x).toBeGreaterThanOrEqual(margin + 80);
      expect(column?.x).toBeLessThanOrEqual(370);

      // 1行の文字が通り過ぎる間、少しずつ流す。透けていれば、文字のある所だけ、余白の所と絵が変わる。
      for (let top = 300; top < 330; top += 2) {
        await page.evaluate(
          (y) => window.scrollTo({ top: y, behavior: "instant" }),
          top,
        );
        const blank = await topEdge(margin);
        for (const x of texts) {
          expect(await topEdge(x), `scrolled ${top}, at ${x}`).toBe(blank);
        }
      }
    });
  });
}

test("a heading reached from the outline stops under the bar", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    LONG_REPORT,
  );

  await page.getByRole("button", { name: "結論", exact: true }).press("Enter");

  const heading = page.getByRole("heading", { name: "結論", exact: true });
  await expect(heading).toBeFocused();
  // 帯のすぐ下に着く。離れすぎていれば、移っていない。
  await expect
    .poll(async () => {
      const gap = await gapUnderBar(page, heading);
      return gap >= 0 && gap < 24;
    })
    .toBe(true);
});

test("an element that takes focus under the bar comes out of it", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    LONG_REPORT,
  );
  const tab = page.getByRole("link", { name: "調査結果", exact: true });
  // タブを、帯の裏に置く。画面の中にはあるので、余白がなければ、ブラウザは動かさない。
  await tab.evaluate((element) =>
    window.scrollBy({
      top: element.getBoundingClientRect().top - 8,
      behavior: "instant",
    }),
  );
  expect(await gapUnderBar(page, tab)).toBeLessThan(0);

  await tab.focus();

  await expect.poll(() => gapUnderBar(page, tab)).toBeGreaterThanOrEqual(0);
});

test("focusing an action of the bar leaves the reader where they are", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    LONG_REPORT,
  );
  await scrollToEnd(page);
  const before = await page.evaluate(() => window.scrollY);

  await bar(page).getByRole("button", { name: "完了にする" }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();

  expect(await page.evaluate(() => window.scrollY)).toBe(before);
});

// 320px は、対応するいちばん狭い幅。名前の長い操作でも、「戻る」と重ならず、1行に収まる。
for (const [template, title, action] of [
  ["/items/:review", IN_REVIEW, "修正依頼・質問"],
  ["/items/:post-merge-failed", /./, "完了にする"],
] as const) {
  test(`the narrowest bar keeps the way back beside "${action}"`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 420 });
    await openScreen(page, showcasePath(template), title);

    const boxes = await Promise.all(
      [
        bar(page).getByRole("link"),
        bar(page).getByRole("button", { name: action }),
        bar(page).getByRole("button", { name: "その他の操作" }),
      ].map((target) => target.boundingBox()),
    );
    const edges = boxes.flatMap((box) =>
      box === null ? [Number.NaN] : [box.x, box.x + box.width],
    );
    expect(edges).toEqual(edges.toSorted((a, b) => a - b));
    expect(edges.at(-1)).toBeLessThanOrEqual(320);
  });
}

test("a narrow bar keeps the main action and moves the rest into the menu", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, showcasePath("/items/:review"), IN_REVIEW);
  await expect(bar(page).getByRole("button")).toHaveText([
    "修正依頼・質問",
    "",
  ]);
  const menu = page.getByRole("button", { name: "その他の操作" });

  await menu.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveText([
    "編集",
    "中止",
    "やり直す",
    "削除",
  ]);

  await page.getByRole("menuitem", { name: "編集" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を編集" });
  await expect(dialog).toBeVisible();
  // ダイアログを閉じると、開く前にいた「…」へ戻る。
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(menu).toBeFocused();
});

test.describe("while the server does not answer", () => {
  test.use({
    allowedErrors: {
      patterns: [{ text: /Failed to load resource/, url: /\/cancel$/ }],
    },
  });

  test("an action started from the menu shows on the menu that it waits", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openScreen(page, showcasePath("/items/:stopped"), /./);
    // 共有のサーバーの項目を変えないよう、要求は届けずに、待たせてから落とす。
    const answer = Promise.withResolvers<void>();
    await page.route("**/api/work-items/*/cancel", async (route) => {
      await answer.promise;
      await route.abort();
    });
    await page.getByRole("button", { name: "その他の操作" }).click();

    await page.getByRole("menuitem", { name: "中止" }).click();

    const waiting = page.getByRole("button", { name: "その他の操作 処理中" });
    await expect(waiting).toBeVisible();
    answer.resolve();
    await expect(waiting).toBeHidden();
  });
});
