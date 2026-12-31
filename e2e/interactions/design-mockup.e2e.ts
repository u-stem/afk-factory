/**
 * 設計に添えた画面のモックアップが、外へ通信しないことと、版が替わると読み直すことと、キーボードで大きく開けることと、スマートフォンの幅で横にはみ出さないことを確かめる。
 *
 * 見本は、エージェントが書いた信頼しない HTML である。隔離の決まりは、`src/client/features/work-items/lib/mockup-document.ts` と、同じ所の `sanitize-mockup.ts` にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";
import { DESIGN_REDONE_TITLE } from "@tools/showcase/gate-document-fixtures";

import { openScreen } from "./screen";

const MOCKUP_API = /\/api\/work-items\/[^/]+\/runs\/[^/]+\/mockup$/;

const RUNS_API = /\/api\/work-items\/[^/]+\/runs(\?.*)?$/;

const openMockup = (page: Page) =>
  openScreen(
    page,
    showcasePath("/items/:design-redone/runs"),
    DESIGN_REDONE_TITLE,
  );

// 外の URL を読もうとする見本。押す所は、`data-press` を持つ。
const hostileMockup = (outside: string) => `<!doctype html><html><head>
<link rel="preconnect" href="${outside}"><link rel="dns-prefetch" href="${outside}">
<meta http-equiv="refresh" content="0;url=${outside}/refresh">
<link rel="stylesheet" href="${outside}/css"><link rel="prefetch" href="${outside}/prefetch">
<style>@import url("${outside}/import");@font-face{font-family:f;src:url("${outside}/font")}body{font-family:f;background:url("${outside}/background")}</style>
</head><body><script>fetch("${outside}/script")</script>
<img src="${outside}/image" alt=""><iframe src="${outside}/frame"></iframe><object data="${outside}/object"></object>
<form action="${outside}/form"><button data-press>送る</button></form>
<a data-press href="${outside}/new-tab" target="_blank">新しいタブ</a>
<a data-press href="${outside}/top" target="_top">上の画面</a>
<a data-press href="#here">見本の中</a>
<a data-press href="${outside}/link" ping="${outside}/ping">リンク</a>
</body></html>`;

test.describe("a mockup that tries to reach the network", () => {
  // 止めたことを、ブラウザが `console.error` に出す。
  test.use({
    allowedErrors: {
      patterns: [{ text: /Content Security Policy|sandboxed/, url: /^/ }],
    },
  });

  test("sends nothing, neither when it opens nor when it is clicked", async ({
    page,
  }) => {
    const reached: string[] = [];
    using outside = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        reached.push(new URL(request.url).pathname);
        return new Response("");
      },
    });
    const html = hostileMockup(`http://127.0.0.1:${outside.port}`);
    await page.route(MOCKUP_API, (route) => route.fulfill({ json: { html } }));
    await openMockup(page);
    const opened = page.url();
    const mockup = page.frameLocator('iframe[title="画面のモックアップ"]');
    const targets = mockup.locator("[data-press]");
    await expect(targets).toHaveCount(5);

    // 先につなぐ指定は、要求を出さず、テストのブラウザでは接続も起きない。残っていないことを確かめる。
    await expect(mockup.locator("link, iframe, a[href]")).toHaveCount(0);

    for (const index of [0, 1, 2, 3, 4]) await targets.nth(index).click();
    // 通信しないことは、待つ相手がない。止まっていなければ届くだけの間を置く。
    await page.waitForTimeout(500);

    expect([reached, page.url()]).toEqual([[], opened]);
    // 押した後も、見本が空にならずに残る。
    await expect(targets).toHaveCount(5);
  });
});

test("a mockup keeps its styles, its icons and its embedded images", async ({
  page,
}) => {
  const html = `<style>/* <table> */ b { color: rgb(1, 2, 3); background: url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>") }</style>
<svg><symbol id="close"><path d="M0 0h9v9z"/></symbol><use href="#close"/><image href="data:image/png;base64,AA=="/></svg><b>太い字</b>`;
  await page.route(MOCKUP_API, (route) => route.fulfill({ json: { html } }));
  await openMockup(page);
  const mockup = page.frameLocator('iframe[title="画面のモックアップ"]');

  await expect(mockup.locator("b")).toHaveCSS("color", "rgb(1, 2, 3)");
  await expect(mockup.locator("b")).toHaveCSS("background-image", /<svg/);
  await expect(
    mockup.locator('#close, use[href="#close"], image[href^="data:"]'),
  ).toHaveCount(3);
});

test("the mockup opens large from the keyboard, and Escape gives the focus back", async ({
  page,
}) => {
  await openMockup(page);
  const enlarge = page.getByRole("button", { name: "大きく開く" });

  await enlarge.press("Enter");
  const dialog = page.getByRole("dialog", { name: "画面のモックアップ" });
  await expect(
    dialog
      .frameLocator("iframe")
      .getByRole("heading", { name: "注文の履歴を、名前で絞り込む" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await expect(dialog).toHaveCount(0);
  await expect(enlarge).toBeFocused();
});

test("a revised mockup takes the place of the one that is open", async ({
  page,
}) => {
  let version = 0;
  await page.route(MOCKUP_API, (route) =>
    route.fulfill({ json: { html: `<h1>Version ${version}</h1>` } }),
  );
  await page.route(RUNS_API, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const run of body.items) {
      if (run.design !== null) run.design.mockupVersion = version;
    }
    await route.fulfill({ response, json: body });
  });
  await openMockup(page);
  const heading = page
    .frameLocator('iframe[title="画面のモックアップ"]')
    .getByRole("heading");
  await expect(heading).toHaveText("Version 0");

  version = 1;

  await expect(heading).toHaveText("Version 1", { timeout: 20_000 });
});

// 見本の枠を、画面いっぱいに開く。枠の幅は、狭い画面では、画面の幅と同じになる。
async function enlargeMockup(page: Page) {
  await openMockup(page);
  await page.getByRole("button", { name: "大きく開く" }).press("Enter");
  return page
    .getByRole("dialog", { name: "画面のモックアップ" })
    .frameLocator("iframe");
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the mockup fits its frame, and only the wide screens scroll sideways", async ({
    page,
  }) => {
    const mockup = await enlargeMockup(page);
    await expect(mockup.locator(".narrow")).toBeVisible();

    const widths = await mockup.locator("html").evaluate((root) => ({
      frame: root.clientWidth,
      content: root.scrollWidth,
    }));
    expect(widths).toEqual({ frame: 390, content: 390 });
    const wide = await mockup
      .locator(".wide")
      .evaluateAll((boxes) =>
        boxes.map((box) => box.scrollWidth > box.clientWidth),
      );
    expect(wide).toEqual([true, true]);
  });

  test("the arrow keys scroll a wide screen that has a field in it", async ({
    page,
  }) => {
    const mockup = await enlargeMockup(page);
    const wide = mockup.locator(".wide").nth(1);
    await expect(wide.locator("input")).toHaveCount(1);

    // 前の箱から Tab で移る。直に `focus()` すると、Tab では止まらない箱でも通る。
    await mockup.locator(".wide").first().focus();
    await page.keyboard.press("Tab");
    await expect(wide).toBeFocused();
    await page.keyboard.press("ArrowRight");

    await expect
      .poll(() => wide.evaluate((box) => box.scrollLeft))
      .toBeGreaterThan(0);
  });
});

test("the wide screens fit the frame in the page on a desktop", async ({
  page,
}) => {
  await openMockup(page);
  const wide = page
    .frameLocator('iframe[title="画面のモックアップ"]')
    .locator(".wide");
  await expect(wide).toHaveCount(2);

  const hidden = await wide.evaluateAll((boxes) =>
    boxes.map((box) => box.scrollWidth - box.clientWidth),
  );
  expect(hidden).toEqual([0, 0]);
});

test("the narrow screen of the mockup is 375px wide in a wide frame", async ({
  page,
}) => {
  const mockup = await enlargeMockup(page);

  await expect(mockup.locator(".narrow")).toHaveCSS("width", "375px");
});

test.describe("when the mockup cannot be read at first", () => {
  test.use({
    allowedErrors: { patterns: [{ text: /ERR_FAILED/, url: MOCKUP_API }] },
  });

  test("reloading from the keyboard shows it and moves the focus to its button", async ({
    page,
  }) => {
    await page.route(MOCKUP_API, (route) => route.abort(), { times: 1 });
    await openMockup(page);

    await page.getByRole("button", { name: "再読み込み" }).press("Enter");

    await expect(
      page.getByRole("button", { name: "大きく開く" }),
    ).toBeFocused();
  });
});
