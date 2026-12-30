/**
 * タスクの一覧と履歴の操作を、キーボードで確かめる。
 *
 * 履歴との行き来、履歴に並べるものを選ぶ操作、前にタブだったパスの転送、親と「止めているもの」の開閉である。
 * 残った元の Issue の行が、プロダクトで絞られることと、読めなくても一覧を隠さないことも確かめる。
 * 空の文が消えるときの、下の行の動きだけは、キーボードを使わず、位置を記録して確かめる。
 * 並べ替えは、タスクを書き換えるので、list-reorder.e2e.ts にある。
 *
 * 決まりの SSOT は docs/ui/list.md にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";
import { LEFTOVER_ISSUE_ITEMS } from "@tools/showcase/seed";

import { openScreen } from "./screen";
import { keepUnfinished } from "./unfinished-items";

const LIST_URL = /:\d+\/$/;

function historyLink(page: Page) {
  return page.getByRole("link", { name: "履歴を見る" });
}

test("the list leads to the history, and going back returns to the link", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");

  await historyLink(page).press("Enter");
  await expect(page).toHaveURL(/\/history$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "履歴" }),
  ).toBeFocused();

  await page
    .getByRole("link", { name: /タスク$/ })
    .last()
    .press("Enter");
  await expect(page).toHaveURL(LIST_URL);
  await expect(historyLink(page)).toBeFocused();
});

// 直接開くか読み込み直すと、直前の画面を覚えていない。そのときの「戻る」は、上の階層へ上がり続ける。
test("going back from an item opened directly climbs to the list and never turns around", async ({
  page,
}) => {
  await openScreen(page, "/history", "履歴");
  const item = await page
    .getByRole("main")
    .locator('a[href^="/items/"]')
    .first()
    .getAttribute("href");
  await openScreen(page, item ?? "", /.+/);

  await page.getByRole("link", { name: "履歴に戻る" }).click();
  await expect(page).toHaveURL(/\/history$/);
  await page.getByRole("link", { name: "タスクに戻る" }).click();
  await expect(page).toHaveURL(LIST_URL);
});

test("the filter of the history adds the reviews without adding history", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  await historyLink(page).press("Enter");
  const filter = page.getByRole("button", { name: /^フィルター/ });
  const review = page.getByRole("link", { name: /store-web#77 のレビュー/ });
  await expect(filter).toHaveText("フィルター: 作業");
  await expect(review).toBeHidden();

  await filter.press("Enter");
  await page.getByRole("menuitemradio", { name: "すべて" }).press("Enter");
  await expect(page).toHaveURL(/\/history\?filter=/);
  await expect(review).toBeVisible();
  await expect(filter).toHaveText("フィルター: すべて");
  await expect(filter).toBeFocused();

  await filter.press("Enter");
  await page.getByRole("menuitemradio", { name: "作業" }).press("Enter");
  await expect(page).toHaveURL(/\/history$/);
  await expect(review).toBeHidden();

  await page.goBack();
  await expect(page).toHaveURL(LIST_URL);
});

test("the history keeps the sub-items inside the row of their parent", async ({
  page,
}) => {
  await openScreen(page, "/history", "履歴");
  const main = page.getByRole("main");
  const parent = main.getByRole("link", {
    name: "注文の履歴を、CSV で書き出せるようにする",
  });
  const toggle = main.getByRole("button", {
    name: "注文の履歴を、CSV で書き出せるようにする のサブタスク4件",
  });
  const child = main.getByRole("link", {
    name: "商品の詳細に、レビューの一覧を出す",
  });
  await expect(parent).toHaveCount(1);
  await expect(child).toHaveCount(0);

  await toggle.press("Enter");
  await child.press("Enter");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "商品の詳細に、レビューの一覧を出す",
    }),
  ).toBeFocused();

  // 戻ると行は閉じているが、親の行から続けられる。
  await page.getByRole("link", { name: "履歴に戻る" }).press("Enter");
  await expect(parent).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});

for (const [old, now, title] of [
  ["/attention", LIST_URL, "タスク"],
  ["/auto", LIST_URL, "タスク"],
  ["/held", LIST_URL, "タスク"],
  ["/done", /\/history$/, "履歴"],
  ["/products/:store/auto", /\/products\/[^/]+$/, "ストア"],
  ["/products/:store/done", /\/products\/[^/]+\/history$/, "ストアの履歴"],
] as const) {
  test(`the old address ${old} opens the screen that took its place`, async ({
    page,
  }) => {
    // 見本のパスには古いものがないので、プロダクトの ID だけを差し替える。
    const path = old.replace(
      "/products/:store",
      showcasePath("/products/:store"),
    );

    await openScreen(page, path, title);

    await expect(page).toHaveURL(now);
  });
}

test("a parent opens all its sub-items, with the finished ones, and closes them", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const toggle = page.getByRole("button", {
    name: "商品のページに、お客さんのレビューを出す のサブタスク 1 / 4 完了",
  });
  const section = page.getByRole("region", { name: /^進行中/ });
  const finished = section.getByRole("link", {
    name: "レビューの表と、読む API を足す",
  });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(finished).toHaveCount(0);

  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(finished).toHaveAccessibleDescription(/完了/);

  await toggle.press("Enter");
  await expect(finished).toHaveCount(0);
  await expect(toggle).toBeFocused();
});

test("a sub-item on a row of its own has a mark that names its parent", async ({
  page,
}) => {
  const note = "「商品のページに、お客さんのレビューを出す」のサブタスク";
  await openScreen(page, "/", "タスク");
  const row = page.getByRole("link", {
    name: "商品の詳細に、レビューの一覧を出す",
  });

  await expect(row).toHaveAccessibleDescription(new RegExp(`^${note}`));
  await row.locator("svg").hover();
  await expect(page.getByRole("tooltip")).toHaveText(note);

  await row.locator("svg").click();
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "商品の詳細に、レビューの一覧を出す",
    }),
  ).toBeVisible();
});

test("a title with the mark of a sub-item keeps its lines in one column", async ({
  page,
}) => {
  // 見本の題が、2行に折り返す幅。
  await page.setViewportSize({ width: 280, height: 800 });
  await openScreen(page, "/", "タスク");

  const title = page
    .getByRole("main")
    .getByRole("link", { description: /のサブタスク/ })
    .first();
  // 印は文字ではないので、文字だけの左端を、行ごとに読む。
  const lefts = await title.evaluate((link) => {
    const lines = new Map<number, number>();
    const texts = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(texts.currentNode);
      for (const { top, left, width } of range.getClientRects()) {
        if (width === 0) continue;
        const line = Math.round(top);
        lines.set(line, Math.min(lines.get(line) ?? left, left));
      }
    }
    return [...lines.values()].map(Math.round);
  });

  expect(lefts).toEqual([lefts[0], lefts[0]]);
});

test("the held work shows only its heading until it is opened", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const held = page.getByRole("region", { name: /^止めているもの/ });
  const toggle = held.getByRole("button", { name: /^止めているもの/ });
  await expect(held.getByRole("listitem")).toHaveCount(0);

  await toggle.press("Enter");

  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(held.getByRole("listitem").first()).toBeVisible();
});

test("a row tells why it waits and what to do next with its link", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const turns = page.getByRole("region", { name: /^要対応/ });

  await expect(
    turns.getByRole("link", { name: "カートの合計を、割引のあとの額で出す" }),
  ).toHaveAccessibleDescription(
    "マージの後の CI が失敗しました CI を確認 (新しいタブで開く)",
  );
});

// 元の Issue が残っているタスクの行。
function leftoverRow(page: Page) {
  return page
    .getByRole("region", { name: /^要対応/ })
    .getByRole("link", { name: LEFTOVER_ISSUE_ITEMS.open.issue.title });
}

test("the page of a product tells only about the issues left open in that product", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/products/:store"), "ストア");
  await expect(leftoverRow(page)).toHaveAccessibleDescription(/残すか選ぶ/);

  await openScreen(page, showcasePath("/products/:blog"), "ブログ");
  await expect(leftoverRow(page)).toHaveCount(0);
});

test.describe("when the issues left open cannot be read", () => {
  const LEFTOVER_API = /\/api\/work-items\/leftover-issues$/;
  test.use({
    allowedErrors: { patterns: [{ text: /ERR_FAILED/, url: LEFTOVER_API }] },
  });

  test("the list still shows the other work", async ({ page }) => {
    await page.route(LEFTOVER_API, (route) => route.abort());
    const failed = page.waitForEvent("requestfailed", (request) =>
      LEFTOVER_API.test(request.url()),
    );

    await openScreen(page, "/", "タスク");

    await failed;
    await expect(historyLink(page)).toBeVisible();
    await expect(leftoverRow(page)).toHaveCount(0);
  });
});

// 空の文の余白が、縮んだ後まで残ると、消えたときに下の行が一度に動く。押そうとした行が逃げる。
test("the rows below the empty text come up without a jump at the end", async ({
  page,
}) => {
  let unfinished = 0;
  let readAgain = false;
  await keepUnfinished(page, () => {
    readAgain = unfinished > 0;
    return unfinished;
  });
  await page.clock.install();
  await openScreen(page, "/", "タスク");
  const empty = page.getByText("タスクはすべて終了しています。");
  await expect(empty).toBeVisible();
  const below = page.getByRole("heading", { name: /^最近終了したもの/ });
  // 止める時刻は、今より後しか選べない。読んでから止めるまでに過ぎたら、読み直す。
  await expect(async () => {
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  }).toPass();

  unfinished = 1;
  // 読み直しが始まったら、時計を進めない。進めると、行が描かれた後の動きを、見る前に終わらせてしまう。
  await expect
    .poll(async () => {
      if (!readAgain) await page.clock.runFor(1000);
      return readAgain;
    })
    .toBe(true);
  await expect(page.getByRole("main").getByRole("region")).toHaveCount(2);
  const topOf = async () => (await below.boundingBox())?.y ?? Number.NaN;
  const tops: number[] = [];
  // 1コマずつ進め、動き(0.3秒)が終わった後まで見る。
  for (let frame = 0; frame < 40; frame += 1) {
    tops.push(await topOf());
    await page.clock.runFor(16);
  }
  // 跳ぶのは、縮み終えた文が、画面から外れるときである。
  await expect(empty).toHaveCount(0);
  tops.push(await topOf());

  const steps = tops
    .slice(1)
    .map((top, index) => Math.abs(top - (tops[index] ?? top)))
    .filter((step) => step > 0);
  // 動きは、だんだん遅くなって終わる。
  expect(steps.length).toBeGreaterThan(5);
  expect(steps.at(-1)).toBeLessThan(5);
});

test("the arrow of a next step follows its words, and every row ends at the same place", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");

  // 文字の右端から矢印までの間と、矢印から行の右端までの間。
  const places = await page
    .locator("main svg.lucide-chevron-right, main svg.lucide-arrow-up-right")
    .evaluateAll((arrows) =>
      arrows.flatMap((arrow) => {
        const words = arrow.parentElement?.firstChild;
        const row = arrow.closest("li");
        if (words?.nodeType !== Node.TEXT_NODE || row === null) return [];
        const range = document.createRange();
        range.selectNodeContents(words);
        const at = arrow.getBoundingClientRect();
        return [
          {
            gap: Math.round(at.left - range.getBoundingClientRect().right),
            end: Math.round(row.getBoundingClientRect().right - at.right),
          },
        ];
      }),
    );

  expect(places.length).toBeGreaterThan(10);
  expect(new Set(places.map(({ gap }) => gap)).size).toBe(1);
  expect(Math.max(...places.map(({ gap }) => gap))).toBeLessThanOrEqual(8);
  expect(new Set(places.map(({ end }) => end)).size).toBe(1);
});
