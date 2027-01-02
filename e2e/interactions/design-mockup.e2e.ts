/**
 * 設計に添えた画面のモックアップが、外へ通信しないことと、版が替わると読み直すことと、枠に出るまで設計を承認できないことと、キーボードで大きく開けることと、枠の中で状態を切り替えられることと、スマートフォンの幅で横にはみ出さず、狭い幅の画面が先に見えることと、仮に決めたことが枠の下に出ることを確かめる。
 *
 * 見本は、エージェントが書いた信頼しない HTML である。隔離の決まりは、`src/client/features/work-items/lib/mockup-document.ts` と、同じ所の `sanitize-mockup.ts` にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Locator, Page, Route } from "@playwright/test";
import { DESIGN_REDONE_TITLE } from "@tools/showcase/gate-document-fixtures";

import { ACTION_ARRIVAL_GUARD_MS } from "@/client/features/work-items/lib/item-actions";

import { settledTop } from "./bottom-sheet";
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
<style>@import url("${outside}/import");@font-face{font-family:f;src:url("${outside}/font")}body{font-family:f;background:url("${outside}/background")}body:has(:checked) b{background:url("${outside}/switched")}</style>
</head><body><script>fetch("${outside}/script")</script>
<img src="${outside}/image" alt=""><iframe src="${outside}/frame"></iframe><object data="${outside}/object"></object>
<form action="${outside}/form"><button data-press>送る</button></form>
<input type="radio" data-press aria-label="切り替え"><b>切り替えた後</b>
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
    await expect(targets).toHaveCount(6);

    // 先につなぐ指定は、要求を出さず、テストのブラウザでは接続も起きない。残っていないことを確かめる。
    await expect(mockup.locator("link, iframe, a[href]")).toHaveCount(0);

    for (const index of [0, 1, 2, 3, 4, 5]) await targets.nth(index).click();
    // 通信しないことは、待つ相手がない。止まっていなければ届くだけの間を置く。
    await page.waitForTimeout(500);

    expect([reached, page.url()]).toEqual([[], opened]);
    // 押した後も、見本が空にならずに残る。
    await expect(targets).toHaveCount(6);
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
      .getByRole("heading", { name: "変更の後（広い幅）" }),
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

// 見本(`tools/showcase/mockup.html`)の、切り替える状態。後ろは、その状態の広い幅の画面の数。
const STATES = [
  ["変更の後", 1],
  ["変更の前", 1],
  ["一致する注文がないとき", 0],
] as const;

test("the mockup opens on the new screen, and the arrow keys switch its states", async ({
  page,
}) => {
  await openMockup(page);
  const mockup = page.frameLocator('iframe[title="画面のモックアップ"]');
  const radio = (name: string) =>
    mockup.getByRole("radio", { name, exact: true });
  const sections = mockup.locator("section:visible");
  const showsOnly = async (name: string) => {
    await expect(sections).toHaveCount(1);
    await expect(sections.getByRole("heading").first()).toHaveText(
      new RegExp(`^${name}`),
    );
  };

  await expect(radio("変更の後")).toBeChecked();
  await showsOnly("変更の後");

  // 枠の外のボタンから Tab で入る。直に `focus()` すると、Tab で届かなくても通る。
  await page.getByRole("button", { name: "大きく開く" }).focus();
  await page.keyboard.press("Tab");
  await expect(radio("変更の後")).toBeFocused();
  for (const name of ["変更の前", "一致する注文がないとき", "変更の後"]) {
    await page.keyboard.press("ArrowDown");
    await expect(radio(name)).toBeFocused();
    await expect(radio(name)).toBeChecked();
    await showsOnly(name);
  }
});

test("the changed part of the new screen is in sight as soon as the page and the large mockup open", async ({
  page,
}) => {
  await openMockup(page);
  const frame = page.locator('iframe[title="画面のモックアップ"]');
  await frame.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await expect(
    frame.contentFrame().locator(".state-after .wide .new"),
  ).toBeInViewport({ ratio: 1 });

  await page.getByRole("button", { name: "大きく開く" }).press("Enter");
  await expect(
    page
      .getByRole("dialog", { name: "画面のモックアップ" })
      .frameLocator("iframe")
      .locator(".state-after .wide .new"),
  ).toBeInViewport({ ratio: 1 });
});

test("what the mockup assumes stands right under its frame", async ({
  page,
}) => {
  await openMockup(page);

  await expect(
    page
      .locator('div:has(> h5:text-is("仮に決めたこと"))')
      .getByRole("listitem"),
  ).toHaveText([
    "打つたびに絞り込み、「検索」のボタンは置きません。",
    "見つからないときは、「見つかりません」だけを出し、欄を消すボタンは置きません。",
  ]);
});

test("the large mockup starts from the new screen, whatever the page shows", async ({
  page,
}) => {
  await openMockup(page);
  await page
    .frameLocator('iframe[title="画面のモックアップ"]')
    .getByRole("radio", { name: "変更の前" })
    .check();
  await page.getByRole("button", { name: "大きく開く" }).press("Enter");

  await expect(
    page
      .getByRole("dialog", { name: "画面のモックアップ" })
      .frameLocator("iframe")
      .getByRole("radio", { name: "変更の後" }),
  ).toBeChecked();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the mockup fits its frame, and only the wide screens scroll sideways", async ({
    page,
  }) => {
    const mockup = await enlargeMockup(page);
    await expect(mockup.locator(".narrow")).toBeVisible();

    for (const [name, wideScreens] of STATES) {
      await mockup.getByRole("radio", { name, exact: true }).check();
      const wide = mockup.locator(".wide:visible");
      await expect(wide).toHaveCount(wideScreens);
      const widths = await mockup.locator("html").evaluate((root) => ({
        frame: root.clientWidth,
        content: root.scrollWidth,
      }));
      expect(widths).toEqual({ frame: 390, content: 390 });
      const scrolls = await wide.evaluateAll((boxes) =>
        boxes.map((box) => box.scrollWidth > box.clientWidth),
      );
      expect(scrolls).toEqual(Array.from({ length: wideScreens }, () => true));
    }
  });

  test("the narrow screen comes first, whole", async ({ page }) => {
    const mockup = await enlargeMockup(page);
    const top = (selector: string) =>
      mockup.locator(`.state-after ${selector}`).boundingBox();

    await expect(mockup.locator(".narrow .new")).toBeInViewport({ ratio: 1 });
    expect((await top(".narrow"))?.y).toBeLessThan(
      (await top(".wide"))?.y ?? 0,
    );
  });

  test("the switch stays in sight at the end of the mockup, and does not cover the focus", async ({
    page,
  }) => {
    // ページの中の枠は、画面の6割の高さなので、見本が収まらず、縦に流れる。
    await openMockup(page);
    const mockup = page.frameLocator('iframe[title="画面のモックアップ"]');
    // 狭い枠では、文書の順が先の広い画面が、狭い画面の下に出る。Tab で、下から上へ戻る。
    const field = mockup.locator(".narrow .new");
    await mockup.locator(".state-after .wide .new").focus();
    const scrolled = await mockup.locator("html").evaluate((root) => {
      root.scrollTop = root.scrollHeight;
      return root.scrollTop;
    });
    expect(scrolled).toBeGreaterThan(0);
    // 下の欄へのフォーカスは、操作の帯が高いほど、ページごと上へ流す。枠の中で留まることだけを見るよう、枠を窓の中に戻す。
    await page
      .locator('iframe[title="画面のモックアップ"]')
      .evaluate((frame) => frame.scrollIntoView({ block: "start" }));

    for (const [name] of STATES) {
      await expect(
        mockup.getByRole("radio", { name, exact: true }),
      ).toBeInViewport({ ratio: 1 });
    }

    // 上へ戻るフォーカスが、留めた切り替えの下に隠れない。
    await page.keyboard.press("Tab");
    await expect(field).toBeFocused();
    const covered = await field.evaluate(
      (element) =>
        (document.querySelector("fieldset")?.getBoundingClientRect().bottom ??
          0) - element.getBoundingClientRect().top,
    );
    expect(covered).toBeLessThanOrEqual(0);
  });

  test("the arrow keys scroll a wide screen that has a field in it", async ({
    page,
  }) => {
    const mockup = await enlargeMockup(page);
    const wide = mockup.locator(".state-after .wide");
    await expect(wide.locator("input")).toHaveCount(1);

    // 状態の切り替えから Tab で移る。直に `focus()` すると、Tab では止まらない箱でも通る。
    await mockup.getByRole("radio", { name: "変更の後" }).focus();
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
  const mockup = page.frameLocator('iframe[title="画面のモックアップ"]');

  for (const name of ["変更の後", "変更の前"]) {
    await mockup.getByRole("radio", { name, exact: true }).check();
    const wide = mockup.locator(".wide:visible");
    await expect(wide).toHaveCount(1);
    expect(
      await wide.evaluate((box) => box.scrollWidth - box.clientWidth),
    ).toBe(0);
  }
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

const APPROVAL_API = /\/design-approval$/;

const LOADING_REASON = "モックアップが出るまで承認できません。";

const FAILED_REASON = "モックアップを読み込めないため、承認できません。";

// 止めた応答を、見本として返すか、失敗させる。
type HeldMockup = { readonly answer: (html: string) => Promise<void> };

// 見本の応答を、テストが返すまで止める。返すのは、届いた順の要求である。
async function holdMockups(
  page: Page,
): Promise<{ readonly next: () => Promise<HeldMockup> }> {
  const arrived: Route[] = [];
  const waiting: ((route: Route) => void)[] = [];
  await page.route(MOCKUP_API, (route) => {
    const take = waiting.shift();
    if (take === undefined) arrived.push(route);
    else take(route);
  });
  return {
    next: async () => {
      const { promise, resolve } = Promise.withResolvers<Route>();
      const route = arrived.shift();
      if (route === undefined) waiting.push(resolve);
      else resolve(route);
      const held = await promise;
      return { answer: (html) => held.fulfill({ json: { html } }) };
    },
  };
}

// 承認の要求を止めて、送った設計の指紋を、送った順に覚える。
async function countApprovals(page: Page): Promise<readonly unknown[]> {
  const sent: unknown[] = [];
  await page.route(APPROVAL_API, async (route) => {
    sent.push(route.request().postDataJSON().digest);
    await route.fulfill({ json: {} });
  });
  return sent;
}

// 実行の応答の、承認を待つ設計を書き替える。
async function rewriteDesign(
  page: Page,
  // oxlint-disable-next-line typescript/no-explicit-any -- 応答の一部だけを替えるので、形を決めない
  rewrite: (design: any) => void,
): Promise<void> {
  await page.route(RUNS_API, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    rewrite(body.items[0].design);
    await route.fulfill({ response, json: body });
  });
}

const approveOf = (page: Page) =>
  page.getByRole("button", { name: /^(この設計で進める|分けて進める)$/ });

// 承認できない理由を読み上げる領域。
const reasonOf = (page: Page) =>
  page.locator("[data-decision-bar]").getByRole("status");

// 承認を、マウスとキーボードの両方で押す。Playwright は、押せないボタンが押せるまで待つので、待たせない。
async function press(approve: Locator): Promise<void> {
  await approve.click({ force: true });
  await approve.press("Enter");
}

// 要求が出ないことは、待つ相手がない。出るなら届くだけの間を置く。
const SETTLE_MS = 300;

async function expectHeld(page: Page, reason: string): Promise<void> {
  await expect(reasonOf(page)).toHaveText(reason);
  await expect(approveOf(page)).toHaveAttribute("aria-disabled", "true");
  await expect(approveOf(page)).toHaveAccessibleDescription(reason);
}

const shownMockup = (page: Page) =>
  page
    .frameLocator('iframe[title="画面のモックアップ"]')
    .getByRole("heading", { level: 1 });

test("the design cannot be approved until its mockup is shown, and a press before that sends nothing later", async ({
  page,
}) => {
  const mockups = await holdMockups(page);
  const sent = await countApprovals(page);
  await openMockup(page);
  const mockup = await mockups.next();
  const approve = approveOf(page);

  await press(approve);
  await page.waitForTimeout(SETTLE_MS);
  expect(sent).toHaveLength(0);
  await expectHeld(page, LOADING_REASON);

  await mockup.answer("<h1>Shown</h1>");
  await expect(shownMockup(page)).toBeVisible();
  await expect(approve).not.toHaveAttribute("aria-disabled");
  await expect(reasonOf(page)).toBeEmpty();
  await expect(approve).toHaveAccessibleDescription("");
  await page.waitForTimeout(SETTLE_MS);
  expect(sent).toHaveLength(0);

  await approve.press("Enter");
  await expect.poll(() => sent.length).toBe(1);
});

test("the sheet of a phone holds the approval too, and tells why", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const mockups = await holdMockups(page);
  const sent = await countApprovals(page);
  await openMockup(page);
  const mockup = await mockups.next();
  await page.getByRole("button", { name: "承認・やり直し" }).click();
  const sheet = page.getByRole("dialog", { name: "設計の確認" });
  const approve = sheet.getByRole("button", { name: "この設計で進める" });
  const top = async () => (await approve.boundingBox())?.y;
  await settledTop(sheet);
  await page.waitForTimeout(ACTION_ARRIVAL_GUARD_MS);

  await press(approve);
  await page.waitForTimeout(SETTLE_MS);
  expect(sent).toHaveLength(0);
  await expect(sheet.getByRole("status")).toHaveText(LOADING_REASON);
  await expect(approve).toHaveAccessibleDescription(LOADING_REASON);
  const before = await top();

  await mockup.answer("<h1>Shown</h1>");
  await expect(approve).not.toHaveAttribute("aria-disabled");
  // 理由の文が消えても、押す所は動かさない。
  expect(await top()).toBe(before);
  await approve.click();
  await expect.poll(() => sent.length).toBe(1);
});

test("a revised mockup holds the approval until it is shown, and the focus stays on the button", async ({
  page,
}) => {
  const revised = "e".repeat(64);
  let version = 0;
  await rewriteDesign(page, (design) => {
    design.mockupVersion = version;
    if (version > 0) design.digest = revised;
  });
  const mockups = await holdMockups(page);
  const sent = await countApprovals(page);
  await openMockup(page);
  await (await mockups.next()).answer("<h1>Version 0</h1>");
  await expect(shownMockup(page)).toHaveText("Version 0");
  const approve = approveOf(page);
  await expect(approve).not.toHaveAttribute("aria-disabled");
  await approve.focus();
  // 文が入る前から同じ要素があることを、後で確かめる。なければ、読み上げられないことがある。
  const region = await reasonOf(page).elementHandle();

  version = 1;
  const mockup = await mockups.next();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(SETTLE_MS);
  expect(sent).toHaveLength(0);
  await expectHeld(page, LOADING_REASON);
  expect(await region?.textContent()).toBe(LOADING_REASON);
  await expect(approve).toBeFocused();

  await mockup.answer("<h1>Version 1</h1>");
  await expect(shownMockup(page)).toHaveText("Version 1");
  await expect(approve).not.toHaveAttribute("aria-disabled");
  await expect(approve).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => sent).toEqual([revised]);
});

test.describe("when the mockup of the design to approve cannot be read", () => {
  test.use({
    allowedErrors: {
      patterns: [{ text: /ERR_FAILED|404/, url: MOCKUP_API }],
    },
  });

  for (const [name, fail] of [
    ["the connection fails", (route: Route) => route.abort()],
    [
      "the mockup is gone",
      (route: Route) =>
        route.fulfill({ status: 404, json: { error: "not_found" } }),
    ],
  ] as const) {
    test(`it can be redone but not approved until a reload shows the mockup (${name})`, async ({
      page,
    }) => {
      let failing = true;
      await page.route(MOCKUP_API, (route) =>
        failing
          ? fail(route)
          : route.fulfill({ json: { html: "<h1>Shown</h1>" } }),
      );
      const sent = await countApprovals(page);
      await openMockup(page);
      const reload = page.getByRole("button", { name: "再読み込み" });
      await expect(reload).toBeVisible();

      await press(approveOf(page));
      await page.waitForTimeout(SETTLE_MS);
      expect(sent).toHaveLength(0);
      await expectHeld(page, FAILED_REASON);

      await page.getByRole("button", { name: "設計をやり直す" }).press("Enter");
      const dialog = page.getByRole("dialog", { name: "設計をやり直す" });
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();

      failing = false;
      await reload.press("Enter");
      await expect(shownMockup(page)).toBeVisible();
      await expect(approveOf(page)).not.toHaveAttribute("aria-disabled");
      await approveOf(page).press("Enter");
      await expect.poll(() => sent.length).toBe(1);
    });
  }
});

for (const [template, title] of [
  ["/items/:split-gate/runs", "お気に入りの商品を、一覧で見られるようにする"],
  [
    "/items/:combined-gate/runs",
    "在庫が少なくなった商品を、店の人にメールで知らせる",
  ],
] as const) {
  test(`the mockup holds the approval on ${template} too`, async ({ page }) => {
    // この見本の設計には、描けたモックアップがない。
    await rewriteDesign(page, (design) => {
      design.mockup = { outcome: "drawn", assumptions: [] };
    });
    const mockups = await holdMockups(page);
    const sent = await countApprovals(page);
    await openScreen(page, showcasePath(template), title);
    const mockup = await mockups.next();

    await press(approveOf(page));
    await page.waitForTimeout(SETTLE_MS);
    expect(sent).toHaveLength(0);
    await expectHeld(page, LOADING_REASON);

    await mockup.answer("<h1>Shown</h1>");
    await expect(shownMockup(page)).toBeVisible();
    await expect(approveOf(page)).not.toHaveAttribute("aria-disabled");
    await approveOf(page).press("Enter");
    await expect.poll(() => sent.length).toBe(1);
  });
}

test("the approval does not move when the mockup is shown", async ({
  page,
}) => {
  const mockups = await holdMockups(page);
  await openMockup(page);
  const mockup = await mockups.next();
  const approve = approveOf(page);
  await expect(approve).toHaveAttribute("aria-disabled", "true");
  // 帯を、窓の下端ではなく、節の終わりに収める。下端に留まっている間は、上の高さが変わっても動かないため。
  const section = page.getByRole("region").filter({ has: approve });
  await section.evaluate((element) =>
    window.scrollBy({
      top: element.getBoundingClientRect().bottom - window.innerHeight * 0.7,
      behavior: "instant",
    }),
  );
  await expect
    .poll(() =>
      page
        .locator("[data-decision-bar]")
        .evaluate((bar) => getComputedStyle(bar, "::before").opacity),
    )
    .toBe("0");
  // 節の始まりから測る。画面は下から滑って現れるので、窓からの位置は、しばらく動くため。
  const offset = () =>
    approve.evaluate(
      (button) =>
        button.getBoundingClientRect().top -
        (button.closest("section")?.getBoundingClientRect().top ?? 0),
    );
  const before = await offset();
  expect(before).toBeGreaterThan(0);

  await mockup.answer("<h1>Shown</h1>");
  await expect(approve).not.toHaveAttribute("aria-disabled");

  expect(await offset()).toBeCloseTo(before, 0);
});
