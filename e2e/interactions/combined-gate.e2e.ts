/**
 * 要件と設計の門をまとめた確認を確かめる。
 *
 * 要点を先に出して、承認のボタンが1つであることと、要件からやり直すダイアログの説明を確かめる。
 * 畳んだ全文は、キーボードで開くと、要件と設計の両方が出ることも確かめる。
 * 要点が後から届いても、読んでいる全文が動かないことも確かめる。
 * 直さなかった反論は開いたままで、ほかの反論は押すと開くことも確かめる。
 * サーバーの状態は変えないので、承認のボタンは押さない。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import { openScreen } from "./screen";

const RUNS = /\/api\/work-items\/[^/]+\/runs$/;

test("the combined gate shows the overview with one approval, and the redo says that it writes both", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:combined-gate/runs"),
    "在庫が少なくなった商品を、店の人にメールで知らせる",
  );
  const section = page.getByRole("region", { name: "要件と設計の確認" });
  await expect(
    section.getByRole("heading", { name: "取り返しがつかないこと" }),
  ).toBeVisible();
  await expect(
    section.getByRole("button", { name: "この設計で進める" }),
  ).toHaveCount(1);
  await expect(section).toContainText("要件と設計の両方を承認します");

  const redo = section.getByRole("button", { name: "要件からやり直す" });
  await redo.press("Enter");
  const dialog = page.getByRole("dialog", { name: "要件をやり直す" });
  await expect(dialog).toContainText("まとめて確認します");

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("the text of both documents is folded, and opens with Enter", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:combined-gate/runs"),
    "在庫が少なくなった商品を、店の人にメールで知らせる",
  );
  const toggle = page.getByRole("button", { name: "要件と設計の全文" });
  const headings = ["要件", "設計"].map((name) =>
    page.getByRole("heading", { level: 3, name, exact: true }),
  );
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  for (const heading of headings) await expect(heading).toHaveCount(0);

  await toggle.press("Enter");

  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  for (const heading of headings) await expect(heading).toBeVisible();
});

test("an overview that arrives later waits until the tab is opened again", async ({
  page,
}) => {
  const overview = page.getByRole("heading", {
    name: "取り返しがつかないこと",
  });
  const fullText = page.getByText("受け入れ条件", { exact: true });
  await page.route(RUNS, async (route) => {
    const response = await route.fetch();
    const { items } = await response.json();
    await route.fulfill({
      response,
      json: {
        items: items.map((run: { design: object | null }) => ({
          ...run,
          design: run.design && { ...run.design, overview: null },
        })),
      },
    });
  });
  await openScreen(
    page,
    showcasePath("/items/:combined-gate/runs"),
    "在庫が少なくなった商品を、店の人にメールで知らせる",
  );
  await expect(fullText).toBeVisible();
  await page.unroute(RUNS);

  // 1回目は、差し替えをやめる前に始まった読み出しかもしれない。
  await page.waitForResponse(RUNS);
  await page.waitForResponse(RUNS);
  await expect(fullText).toBeVisible();
  await expect(overview).toHaveCount(0);

  await page.getByRole("link", { name: "説明", exact: true }).click();
  await page.getByRole("link", { name: "状況", exact: true }).click();
  await expect(overview).toBeVisible();
});

test.describe("on the narrowest phone", () => {
  test.use({ viewport: { width: 320, height: 844 } });

  test("the overview fits the width of the screen", async ({ page }) => {
    await openScreen(
      page,
      showcasePath("/items/:combined-gate/runs"),
      "在庫が少なくなった商品を、店の人にメールで知らせる",
    );
    await expect(
      page.getByRole("heading", { name: "採らなかった案" }),
    ).toBeVisible();

    const { frame, content } = await page.locator("html").evaluate((root) => ({
      frame: root.clientWidth,
      content: root.scrollWidth,
    }));

    expect(content).toBe(frame);
  });
});

test("the objection that was left is open, and the others open with Enter", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:combined-gate/runs"),
    "在庫が少なくなった商品を、店の人にメールで知らせる",
  );
  const left = page.getByText(
    "2つの注文が同時に確定すると、同じ商品を2回知らせる",
  );
  const other = page.getByText("注文の取り消しで戻る在庫が、抜けている");
  const toggle = page.getByRole("button", { name: /ほかの反論2件/ });
  await expect(left).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(other).toBeHidden();

  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(other).toBeVisible();

  await toggle.press("Space");
  await expect(other).toBeHidden();
});
