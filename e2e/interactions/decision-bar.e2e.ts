/**
 * 人が決める節(要件と設計の確認、ワークフローの変更)のボタンが、節を読んでいる間、窓の下端に留まることを確かめる。
 *
 * 留まる帯に隠れて困るもの(キーボードで選んだ要素)と、帯に重なって困るもの(右下のアシスタントのボタン、スマホの下の帯)も確かめる。
 * サーバーの状態は変えないので、承認のボタンは押さない。
 * 決まりの SSOT は docs/ui/detail.md の「決める操作の帯」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Locator, Page } from "@playwright/test";

import { openScreen } from "./screen";

const DESIGN_GATE = "/items/:design-gate/runs";

/**
 * 節の画面を開き、位置を測れるようになるまで待つ。
 *
 * 設計の見本の図は、後から描かれて、下にあるものを動かすため。
 */
async function openSection(page: Page, template: string): Promise<void> {
  await openScreen(page, showcasePath(template), /./);
  if (template === DESIGN_GATE) {
    await expect(
      page.getByRole("img", { name: "図", exact: true }),
    ).toBeVisible();
  }
}

const bar = (page: Page) => page.locator("[data-decision-bar]");

async function edgesOf(
  target: Locator,
): Promise<{ readonly top: number; readonly bottom: number }> {
  const box = await target.boundingBox();
  return box === null
    ? { top: Number.NaN, bottom: Number.NaN }
    : { top: box.y, bottom: box.y + box.height };
}

// 帯の上の線の濃さ。文書が帯の下で切れている間だけ、引く。
const lineOf = (page: Page) =>
  bar(page).evaluate(
    (element) => getComputedStyle(element, "::before").opacity,
  );

for (const [template, approve] of [
  ["/items/:requirements-gate/runs", "この要件で進める"],
  [DESIGN_GATE, "この設計で進める"],
  ["/items/:combined-gate/runs", "この設計で進める"],
  ["/items/:split-gate/runs", "分けて進める"],
  ["/items/:ci-files/runs", "承認して進める"],
] as const) {
  test(`"${approve}" is in sight as soon as ${template} opens, and ends with its section`, async ({
    page,
  }) => {
    await openSection(page, template);
    const button = page.getByRole("button", { name: approve });
    await expect(button).toBeInViewport({ ratio: 1 });
    await expect.poll(() => lineOf(page)).toBe("1");

    // 節の終わりを、窓の中ほどに置く。帯は、窓の下端ではなく、節の終わりに収まる。
    const section = page.getByRole("region").filter({ has: button });
    await section.evaluate((element) =>
      window.scrollBy({
        top: element.getBoundingClientRect().bottom - window.innerHeight * 0.7,
        behavior: "instant",
      }),
    );

    await expect.poll(() => lineOf(page)).toBe("0");
    const { bottom } = await edgesOf(bar(page));
    expect(bottom).toBeLessThanOrEqual((await edgesOf(section)).bottom);
    expect(bottom).toBeLessThan(
      await page.evaluate(() => window.innerHeight * 0.75),
    );
  });
}

test("the files that are left out are told beside the approval", async ({
  page,
}) => {
  // 上限を超えるほどファイルを変えた見本はないので、応答の数だけを替える。
  await page.route("**/api/work-items/*/runs/*/ci-files", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), omitted: 3 },
    });
  });

  await openSection(page, "/items/:ci-files/runs");

  await expect(bar(page).getByText("ほかに3ファイルあります")).toBeInViewport({
    ratio: 1,
  });
});

test("an element that takes focus under the bar comes out of it", async ({
  page,
}) => {
  await openSection(page, DESIGN_GATE);
  const toggle = page.getByRole("button", { name: /反論1件/ });
  const gap = async () =>
    (await edgesOf(bar(page))).top - (await edgesOf(toggle)).bottom;
  // 帯の裏に置く。画面の中にはあるので、余白がなければ、ブラウザは動かさない。
  await toggle.evaluate((element) =>
    window.scrollBy({
      top: element.getBoundingClientRect().bottom - window.innerHeight + 8,
      behavior: "instant",
    }),
  );
  expect(await gap()).toBeLessThan(0);

  await toggle.focus();

  await expect.poll(gap).toBeGreaterThanOrEqual(0);
});

test("focusing the actions of the bar leaves the reader where they are", async ({
  page,
}) => {
  await openSection(page, DESIGN_GATE);
  await page.evaluate(() => window.scrollTo({ top: 300, behavior: "instant" }));

  await bar(page).getByRole("button", { name: "この設計で進める" }).focus();
  await page.keyboard.press("Tab");
  await expect(
    bar(page).getByRole("button", { name: "設計をやり直す" }),
  ).toBeFocused();

  expect(await page.evaluate(() => window.scrollY)).toBe(300);
});

test("a short window keeps its height for the document", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await openSection(page, DESIGN_GATE);
  const button = page.getByRole("button", { name: "この設計で進める" });

  await expect(button).toBeAttached();
  await page.evaluate(() => window.scrollTo({ top: 400, behavior: "instant" }));

  await expect(button).not.toBeInViewport();
});

// 800px は、帯の右を空けなければ、1行に並んだボタンの端がアシスタントのボタンに届く幅である。
test("no action of the bar runs under the assistant's button", async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 844 });
  await openSection(page, DESIGN_GATE);
  const assistant = await page
    .getByRole("button", { name: "アシスタントに聞く" })
    .boundingBox();
  const actions = bar(page).getByRole("button");
  await expect(actions).toHaveCount(3);
  await expect(actions.first()).toBeInViewport({ ratio: 1 });

  const rights = await actions.evaluateAll((elements) =>
    elements.map((element) => element.getBoundingClientRect().right),
  );
  expect(Math.max(...rights)).toBeLessThanOrEqual(assistant?.x ?? 0);
});

// 320px は、対応するいちばん狭い幅。
for (const width of [320, 390]) {
  test(`the bar stays above the bar of the phone at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openSection(page, DESIGN_GATE);
    const actions = bar(page).getByRole("button");
    await expect(actions).toHaveCount(3);
    await expect(actions.last()).toBeInViewport({ ratio: 1 });

    const phoneBar = page
      .getByRole("navigation", { name: "メイン" })
      .getByRole("list");
    // 狭いと題が何行にもなり、開いたときは節の始まりが低い。節を読んでいる所まで流す。
    await page.evaluate(() =>
      window.scrollTo({ top: 300, behavior: "instant" }),
    );
    // 画面は、下から滑って現れる。止まるまで待つ。
    const gap = async () =>
      (await edgesOf(phoneBar)).top - (await edgesOf(bar(page))).bottom;
    await expect.poll(gap).toBeCloseTo(0, 0);
  });
}
