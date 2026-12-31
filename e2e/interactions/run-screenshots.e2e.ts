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

// 枠の縁(上下左右の、境界線のすぐ内側)を撮る。フォーカスの輪は、枠の中身か外の箱に隠れても、計算されたスタイルには残るので、描かれた絵で比べる。
// 角は除く。丸い角の外に漏れた色を、輪と読み違えないため。
async function edgesOf(page: Page, frame: Locator): Promise<string[]> {
  const box = await frame.boundingBox();
  if (box === null) throw new Error("the frame is not drawn");
  const corner = 16;
  const x = Math.ceil(box.x);
  const y = Math.ceil(box.y);
  const right = Math.floor(box.x + box.width);
  const bottom = Math.floor(box.y + box.height);
  const across = { x: x + corner, width: right - x - corner * 2, height: 1 };
  const down = { y: y + corner, width: 1, height: bottom - y - corner * 2 };
  const strips = [
    { ...across, y: y + 1 },
    { ...across, y: bottom - 2 },
    { ...down, x: x + 1 },
    { ...down, x: right - 2 },
  ];
  const edges: string[] = [];
  for (const clip of strips) {
    const shot = await page.screenshot({ clip, animations: "disabled" });
    edges.push(shot.toString("base64"));
  }
  return edges;
}

// フォーカスのある枠の4辺すべてに、輪が見えることを確かめる。フォーカスを外した絵と比べる。
async function expectVisibleRing(page: Page, frame: Locator): Promise<void> {
  await expect(frame).toBeFocused();
  await frame.evaluate((node) => node.scrollIntoView({ block: "center" }));
  // ダイアログの開く動きが終わるまで待つ。動きの途中では、輪がなくても絵が変わるため。
  let before = "";
  await expect(async () => {
    const now = JSON.stringify(await frame.boundingBox());
    const still = now === before;
    before = now;
    expect(still).toBe(true);
  }).toPass({ intervals: [100] });
  const focused = await edgesOf(page, frame);
  await frame.evaluate((node: HTMLElement) => node.blur());
  const blurred = await edgesOf(page, frame);
  expect(focused.map((edge, index) => edge !== blurred[index])).toEqual([
    true,
    true,
    true,
    true,
  ]);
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

for (const place of ["the page", "the dialog"] as const) {
  test(`the focus ring of the image is not hidden (in ${place})`, async ({
    page,
  }) => {
    await openScreened(page);
    await drawnWidth(imageOf(page, "注文の履歴（広い幅）"));
    const dialog = page.getByRole("dialog", { name: "実装した画面" });
    if (place === "the dialog") {
      await page.getByRole("button", { name: "大きく見比べる" }).press("Enter");
    }
    const image = imageOf(
      place === "the page" ? page : dialog,
      "注文の履歴（広い幅）",
    );
    await drawnWidth(image);
    if (place === "the page") {
      await page.getByRole("radio", { name: "広い幅" }).focus();
    }
    await expect(async () => {
      await page.keyboard.press("Tab");
      await expect(image).toBeFocused({ timeout: 100 });
    }).toPass();

    await expectVisibleRing(page, image);
  });
}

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

for (const place of ["the page", "the dialog"] as const) {
  test.describe(`after a side is read again (in ${place})`, () => {
    test.use({
      allowedErrors: {
        patterns: [
          { text: /ERR_FAILED|404/, url: MOCKUP_API },
          { text: /ERR_FAILED/, url: IMAGE_API },
        ],
      },
    });

    const openPlace = async (page: Page) => {
      await openScreened(page);
      const reload = page.getByRole("button", { name: "再読み込み" });
      await expect(reload).toBeVisible();
      if (place === "the page") return page;
      await page.getByRole("button", { name: "大きく見比べる" }).press("Enter");
      return page.getByRole("dialog", { name: "実装した画面" });
    };

    test("the ring of the mockup is visible", async ({ page }) => {
      await page.route(MOCKUP_API, (route) => route.abort(), { times: 1 });
      const scope = await openPlace(page);
      await scope.getByRole("button", { name: "再読み込み" }).press("Enter");
      await expect(mockupOf(scope, "承認したモックアップ")).toBeVisible();

      await expectVisibleRing(
        page,
        scope.locator('iframe[title="承認したモックアップ"]'),
      );
    });

    test("the text takes the focus when the mockup turns out to be gone", async ({
      page,
    }) => {
      let calls = 0;
      await page.route(MOCKUP_API, (route) => {
        calls += 1;
        return calls === 1
          ? route.abort()
          : route.fulfill({ status: 404, json: { error: "not_found" } });
      });
      const scope = await openPlace(page);
      await scope.getByRole("button", { name: "再読み込み" }).press("Enter");

      await expect(scope.locator(":focus")).toHaveText(
        "モックアップは残っていません。",
      );
      // 続きから進める。次に止まるのは、画像の枠である。
      await page.keyboard.press("Tab");
      await expect(imageOf(scope, "注文の履歴（広い幅）")).toBeFocused();
    });

    test("the failure takes the focus when the image read again cannot be drawn", async ({
      page,
    }) => {
      let calls = 0;
      await page.route(IMAGE_API, (route) => {
        calls += 1;
        return calls === 1
          ? route.abort()
          : route.fulfill({ contentType: "image/png", body: "broken" });
      });
      const scope = await openPlace(page);
      const reload = scope.getByRole("button", { name: "再読み込み" });
      await reload.press("Enter");

      await expect(scope.locator(":focus")).toContainText(
        "画像を読み込めませんでした",
      );
      await page.keyboard.press("Tab");
      await expect(reload).toBeFocused();
    });
  });
}

// 枠がフォーカスを受けるたびに、枠の名前をページに残す。すぐに移るフォーカスは、後から見ても分からないため。
async function watchFrameFocus(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    document.body.dataset["frames"] = "[]";
    // oxlint-disable-next-line typescript/unbound-method -- 差し替える前の動きを、下で `call` で呼ぶため。
    const focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (options) {
      focus.call(this, options);
      const name =
        this.getAttribute("title") ?? this.getAttribute("aria-label");
      if (!this.matches("iframe, [role=region]")) return;
      const names: unknown = JSON.parse(
        document.body.dataset["frames"] ?? "[]",
      );
      if (!Array.isArray(names)) return;
      document.body.dataset["frames"] = JSON.stringify([...names, name]);
    };
  });
  return () =>
    page.evaluate((): string[] =>
      JSON.parse(document.body.dataset["frames"] ?? "[]"),
    );
}

test.describe("after a side is read again", () => {
  test.use({
    allowedErrors: {
      patterns: [
        { text: /ERR_FAILED/, url: IMAGE_API },
        { text: /ERR_FAILED/, url: MOCKUP_API },
      ],
    },
  });

  const IMAGE = "注文の履歴（広い幅）";
  const MOCKUP = "承認したモックアップ";
  const SIDES = [
    ["the image", [IMAGE_API], [IMAGE]],
    ["the mockup", [MOCKUP_API], [MOCKUP]],
    ["both", [IMAGE_API, MOCKUP_API], [MOCKUP, IMAGE]],
  ] as const;

  for (const place of ["the page", "the dialog"] as const) {
    for (const [side, apis, names] of SIDES) {
      test(`the frames leave the focus alone when the dialog opens and closes (${side}, in ${place})`, async ({
        page,
      }) => {
        for (const api of apis) {
          await page.route(api, (route) => route.abort(), { times: 1 });
        }
        await openScreened(page);
        const enlarge = page.getByRole("button", { name: "大きく見比べる" });
        const dialog = page.getByRole("dialog", { name: "実装した画面" });
        const scope = place === "the page" ? page : dialog;
        const reload = scope.getByRole("button", { name: "再読み込み" });
        await expect(
          page.getByRole("button", { name: "再読み込み" }),
        ).toHaveCount(names.length);
        if (place === "the dialog") await enlarge.press("Enter");
        const focused = await watchFrameFocus(page);

        // 上から順に読み直す。モックアップが先である。
        for (const [index, name] of names.entries()) {
          await reload.first().press("Enter");
          await expect(reload).toHaveCount(names.length - index - 1);
          await expect(
            name === MOCKUP
              ? scope.locator(`iframe[title="${name}"]`)
              : imageOf(scope, name),
          ).toBeFocused();
        }
        expect(await focused()).toEqual([...names]);

        // 読み直した場所によらず、閉じる、開く、閉じるを通す。
        if (place === "the page") await enlarge.press("Enter");
        for (const again of [true, false]) {
          // モックアップの枠の中では、Esc は枠の文書に届くので、ボタンで閉じる。
          await dialog.getByRole("button", { name: "閉じる" }).press("Enter");
          await expect(dialog).toHaveCount(0);
          await expect(enlarge).toBeFocused();
          // 押したボタンにフォーカスを移さないブラウザと同じに、フォーカスがないまま開く。
          if (again) {
            await enlarge.evaluate((button: HTMLElement) => {
              button.blur();
              button.click();
            });
          }
        }
        expect(await focused()).toEqual([...names]);
      });
    }
  }
});

test.describe("while the image is read again", () => {
  test.use({
    allowedErrors: { patterns: [{ text: /ERR_FAILED/, url: IMAGE_API }] },
  });

  for (const act of [
    "the dialog opens and closes",
    "another image is chosen",
  ]) {
    test(`the frame does not take the focus when ${act}`, async ({ page }) => {
      const released = Promise.withResolvers<void>();
      let calls = 0;
      await page.route(IMAGE_API, async (route) => {
        calls += 1;
        if (calls === 1) return route.abort();
        await released.promise;
        return route.continue();
      });
      await openScreened(page);
      const focused = await watchFrameFocus(page);
      await page.getByRole("button", { name: "再読み込み" }).press("Enter");

      if (act === "another image is chosen") {
        const narrow = page.getByRole("radio", { name: "狭い幅" });
        await narrow.press("Space");
        // 押したボタンにフォーカスを移さないブラウザと同じに、フォーカスをなくす。
        await narrow.evaluate((radio: HTMLElement) => radio.blur());
        released.resolve();
        await drawnWidth(imageOf(page, "注文の履歴（狭い幅）"));
      } else {
        const enlarge = page.getByRole("button", { name: "大きく見比べる" });
        const dialog = page.getByRole("dialog", { name: "実装した画面" });
        await enlarge.press("Enter");
        await expect(dialog).toBeVisible();
        released.resolve();
        await drawnWidth(imageOf(dialog, "注文の履歴（広い幅）"));
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(enlarge).toBeFocused();
      }
      expect(await focused()).toEqual([]);
    });
  }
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
