/**
 * 統計を、プロダクトとリポジトリで絞り込む操作を確かめる。
 *
 * 見せる数字は、画面を通さずに API から読んだ、同じ条件の数字と比べる。
 * 決まりの SSOT は docs/ui/stats.md の「絞り込み」にある。
 */

import { findViolations } from "@e2e/accessibility";
import { expect, test } from "@e2e/fixtures";
import { readServer } from "@e2e/server-handoff";
import type { Locator, Page } from "@playwright/test";
import { rememberAccessKey } from "@tools/e2e-support/access-key";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const PRODUCT = "ストア";
const REPOSITORY = "acme/store-web";
const OTHER_REPOSITORY = "acme/store-admin";
// 名前の順で、最初のリポジトリ。
const FIRST_REPOSITORY = "acme/blog-api";
// 形は正しいが、どのプロダクトでもない ID。消したプロダクトと同じに見える。
const GONE_PRODUCT = "0199a6c0-0000-7000-8000-000000000009";
const TABS = ["概要", "品質", "費用", "失敗"] as const;

const products = (page: Page) =>
  page.getByRole("combobox", { name: "プロダクト" });
const repositories = (page: Page) =>
  page.getByRole("combobox", { name: "リポジトリ" });
const periods = (page: Page) => page.getByRole("combobox", { name: "期間" });
const tab = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "表示" })
    .getByRole("link", { name, exact: true });
const tile = (page: Page, name: string) =>
  page
    .getByRole("radiogroup", { name: "推移に出す数字" })
    .getByRole("radio", { name: new RegExp(`^${name}`) });

// 開いた選択欄の端の選択肢へ、キーボードで移って選ぶ。フォーカスは遅れて移るので、着いてから決める。
async function chooseEnd(page: Page, key: "Home" | "End") {
  const options = page.getByRole("option");
  await expect(options.first()).toBeVisible();
  await page.keyboard.press(key);
  await expect(key === "End" ? options.last() : options.first()).toBeFocused();
  await page.keyboard.press("Enter");
}

async function choose(page: Page, select: Locator, name: string) {
  await select.click();
  await page.getByRole("option", { name, exact: true }).click();
  await expect(select).toHaveText(name);
  await expect(select).toBeFocused();
}

// 開いている画面と同じ両端の日付で、絞り込みだけを決めて、マージした PR の数を API から読む。
async function mergedCounts(page: Page) {
  const { url, accessKey } = readServer();
  rememberAccessKey(url, accessKey);
  const answered = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/metrics",
  );
  await openScreen(page, "/stats/overview", "統計");
  const { searchParams } = new URL((await answered).url());
  const query = {
    since: searchParams.get("since") ?? "",
    until: searchParams.get("until") ?? "",
  };
  return async (scope: {
    readonly product?: string;
    readonly repository?: string;
  }) => {
    const response = await expectStatus(
      apiOf(url).metrics.$get({ query: { ...query, ...scope } }),
      200,
      "GET /api/metrics",
    );
    return (await response.json()).mergedCount;
  };
}

const productIdIn = (page: Page) =>
  new URL(page.url()).searchParams.get("product") ?? "";

test("choosing a product and a repository counts only their records", async ({
  page,
}) => {
  const countOf = await mergedCounts(page);
  const merged = tile(page, "マージした PR");
  const showsCountOf = async (scope: Parameters<typeof countOf>[0]) => {
    const count = await countOf(scope);
    await expect(merged).toHaveAccessibleName(
      new RegExp(`^マージした PR ${count} `),
    );
    return count;
  };
  const all = await showsCountOf({});

  await choose(page, products(page), PRODUCT);
  const product = productIdIn(page);
  const ofProduct = await showsCountOf({ product });
  await choose(page, repositories(page), OTHER_REPOSITORY);
  const ofBoth = await showsCountOf({ product, repository: OTHER_REPOSITORY });
  await choose(page, products(page), "すべてのプロダクト");
  const ofRepository = await showsCountOf({ repository: OTHER_REPOSITORY });
  await choose(page, repositories(page), "すべてのリポジトリ");
  await showsCountOf({});

  // 見本の数字が、絞っても変わらないものになっていないことを確かめる。
  expect(all).toBeGreaterThan(ofProduct);
  expect(ofProduct).toBeGreaterThan(ofBoth);
  expect(ofRepository).toBeGreaterThanOrEqual(ofBoth);
  await expect(page).toHaveURL((url) => url.search === "");
});

test("the choice stays across the tabs, the period, a reload and going back", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  await openScreen(page, "/stats/overview", "統計");
  await choose(page, products(page), "未定");
  await choose(page, repositories(page), REPOSITORY);
  const isKept = async () => {
    await expect(products(page)).toHaveText("未定");
    await expect(repositories(page)).toHaveText(REPOSITORY);
  };

  for (const name of TABS) {
    await tab(page, name).click();
    await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
    await isKept();
  }
  await choose(page, periods(page), "直近7日");
  await isKept();
  await expect(tab(page, "失敗")).toHaveAttribute("aria-current", "page");

  await page.reload();
  await isKept();
  await expect(periods(page)).toHaveText("直近7日");

  await page.getByRole("link", { name: "タスク", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("タスク");
  await page.goBack();
  await isKept();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/stats/failures" &&
      url.searchParams.get("product") === "none" &&
      url.searchParams.get("repository") === REPOSITORY &&
      url.searchParams.get("period") === "7d",
  );
});

test("narrowing keeps the scroll position and adds nothing to the history", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await openScreen(page, "/stats/quality", "統計");
  const entries = await page.evaluate(() => history.length);
  // クリックは、押す前に画面を流すことがあるので、キーボードで選ぶ。上の帯は流れて消えるので、少しだけ流す。
  await repositories(page).focus();
  await page.evaluate(() => window.scrollTo({ top: 30, behavior: "instant" }));

  await page.keyboard.press("Enter");
  await chooseEnd(page, "End");

  await expect(repositories(page)).not.toHaveText("すべてのリポジトリ");
  await expect(tab(page, "品質")).toHaveAttribute("aria-current", "page");
  expect(await page.evaluate(() => [history.length, window.scrollY])).toEqual([
    entries,
    30,
  ]);
});

test("the link of the notice keeps the period and what is narrowed", async ({
  page,
}) => {
  await openScreen(
    page,
    `/stats/quality?period=7d&product=none&repository=${encodeURIComponent(REPOSITORY)}`,
    "統計",
  );

  await page.getByRole("link", { name: "内訳を開く" }).press("Enter");

  await expect(tab(page, "失敗")).toHaveAttribute("aria-current", "page");
  await expect(products(page)).toHaveText("未定");
  await expect(repositories(page)).toHaveText(REPOSITORY);
  await expect(periods(page)).toHaveText("直近7日");
});

test("the link of the notice opens the whole factory from another screen", async ({
  page,
}) => {
  await openScreen(page, "/history", "履歴");

  await page.getByRole("link", { name: "内訳を開く" }).press("Enter");

  await expect(page).toHaveURL(
    (url) => url.pathname === "/stats/failures" && url.search === "",
  );
});

test("numbers that cannot be narrowed are told to be of the whole factory", async ({
  page,
}) => {
  await openScreen(page, "/stats/failures", "統計");
  const main = page.getByRole("main");
  const wide = main.getByText(/ファクトリー全体/);
  const errors = await tile(page, "内部エラー").getAttribute("aria-label");
  await expect(wide).toHaveCount(0);

  await choose(page, products(page), PRODUCT);

  for (const name of ["内部エラー", "予期しない停止"]) {
    await expect(tile(page, name)).toHaveAccessibleName(/ファクトリー全体$/);
  }
  if (errors !== null) {
    await expect(tile(page, "内部エラー")).toHaveAccessibleName(
      `${errors} ファクトリー全体`,
    );
  }
  await expect(
    main.getByRole("heading", {
      name: "内部エラーの場所と種類（ファクトリー全体）",
    }),
  ).toBeVisible();
  await expect(
    main.getByRole("heading", { name: "日ごとの推移", exact: true }),
  ).toBeVisible();

  await tile(page, "内部エラー").click();
  await expect(
    main.getByRole("heading", { name: "日ごとの推移（ファクトリー全体）" }),
  ).toBeVisible();

  await tab(page, "概要").click();
  await expect(main.getByText("内部エラー（ファクトリー全体）")).toBeVisible();
  await expect(
    main.getByText("予期しない停止（ファクトリー全体）"),
  ).toBeVisible();
});

// 名前の折り返しが、値の長さで変わりうる幅と、そこで出す件数。undefined は見本の件数のまま、null は「記録なし」。
// 狭い幅では、文字が大きくなり、同じ値でも広い場所が要る。
const MARKED_ROWS = [
  { width: 1280, count: undefined },
  { width: 1440, count: undefined },
  { width: 1280, count: 120 },
  { width: 380, count: 1234 },
  { width: 1440, count: null },
  { width: 400, count: null },
] as const;
for (const { width, count } of MARKED_ROWS) {
  const shown = count === undefined ? "the sample counts" : `count ${count}`;
  test(`the marked rows keep their height when the numbers arrive (${width}px, ${shown})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const answer = Promise.withResolvers<void>();
    await page.route(
      (url) => url.pathname.startsWith("/api/metrics"),
      async (route) => {
        await answer.promise;
        const response = await route.fetch();
        const metrics = await response.json();
        // 区切りごとの数字の応答は、そのまま返す。
        if (count !== undefined && "internalErrors" in metrics) {
          metrics.internalErrors.count = count;
          metrics.unexpectedStops.count = count;
        }
        await route.fulfill({ response, json: metrics });
      },
    );
    await page.goto("/stats/overview?product=none");
    const names = ["内部エラー", "予期しない停止"];
    const heights = () =>
      Promise.all(
        names.map(async (name) => {
          const row = page
            .getByRole("main")
            .getByText(`${name}（ファクトリー全体）`)
            .locator("..");
          return (await row.boundingBox())?.height;
        }),
      );
    await expect(
      page.getByRole("progressbar", { name: "読み込み中" }),
    ).toBeVisible();
    const waiting = await heights();
    answer.resolve();
    await expect(tile(page, "マージした PR")).toBeVisible();

    expect(await heights()).toEqual(waiting);
  });
}

test("the initial words of the selects are never cut", async ({ page }) => {
  await openScreen(page, "/stats/overview", "統計");
  for (const width of [375, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const select of [products(page), repositories(page)]) {
      await expect(select).toBeVisible();
      expect(
        await select
          .locator(".truncate")
          .evaluate((text) => text.scrollWidth - text.clientWidth),
      ).toBe(0);
    }
  }
});

test("the numbers of the last choice never stand under the next one", async ({
  page,
}) => {
  await openScreen(page, "/stats/overview", "統計");
  const before =
    (await tile(page, "マージした PR").getAttribute("aria-label")) ?? "";
  const answer = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname.startsWith("/api/metrics"),
    async (route) => {
      await answer.promise;
      await route.continue();
    },
  );
  // 描き替わるたびに、選択欄の文字と、数字の組を書き留める。
  await page.evaluate(() => {
    const seen = new Set<string>();
    const look = () => {
      const chosen = document.querySelector(
        '[role="combobox"][aria-label="リポジトリ"]',
      )?.textContent;
      const number = document
        .querySelector('main [role="radio"]')
        ?.getAttribute("aria-label");
      seen.add(`${chosen}: ${number ?? "waiting"}`);
    };
    look();
    new MutationObserver(look).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    });
    Object.assign(window, { seenPairs: seen });
  });

  await repositories(page).click();
  await page.getByRole("option", { name: "acme/blog-web" }).click();
  await expect(
    page.getByRole("progressbar", { name: "読み込み中" }),
  ).toBeVisible();
  await expect(repositories(page)).toHaveText("acme/blog-web");
  answer.resolve();
  await expect(tile(page, "マージした PR")).toBeVisible();

  const pairs = await page.evaluate((): unknown => [
    ...Reflect.get(window, "seenPairs"),
  ]);
  expect(before).toMatch(/^マージした PR /);
  expect(pairs).toEqual([
    `すべてのリポジトリ: ${before}`,
    "acme/blog-web: waiting",
    `acme/blog-web: ${await tile(page, "マージした PR").getAttribute("aria-label")}`,
  ]);
});

// 数字の応答を遅らせる。ずっと止めないのは、骨組みに替わると消えるリンクも、後から押せるようにするため。
const ANSWER_DELAY_MS = 1500;

// 閉じた選択欄に文字を打ち、その文字で始まる、次の選択肢を選ぶ。
// 開いて選ぶと、一覧が開く動きの間に、先の選択が画面に出てしまうことがある。
const typeInto = (select: Locator, key: string) =>
  select.dispatchEvent("keydown", { key });

test.describe("doing the next thing before the numbers of the last choice arrive", () => {
  const nextSteps = [
    {
      what: "choosing a repository",
      act: (page: Page) => typeInto(repositories(page), "a"),
      path: "/stats/overview",
      search: { product: "none", repository: FIRST_REPOSITORY },
    },
    {
      what: "choosing a period",
      act: (page: Page) => typeInto(periods(page), "直"),
      path: "/stats/overview",
      search: { product: "none", period: "12w" },
    },
    {
      what: "opening a tab",
      act: (page: Page) => tab(page, "費用").click(),
      path: "/stats/costs",
      search: { product: "none" },
    },
    {
      what: "opening the details of a summary",
      act: (page: Page) =>
        page.getByRole("link", { name: "費用を詳しく見る" }).click(),
      path: "/stats/costs",
      search: { product: "none" },
    },
    {
      what: "opening the link of the notice",
      act: (page: Page) =>
        page.getByRole("link", { name: "内訳を開く" }).click(),
      path: "/stats/failures",
      search: { product: "none" },
    },
  ] as const;

  const delayNumbers = (page: Page) =>
    page.route(
      (url) => url.pathname.startsWith("/api/metrics"),
      async (route) => {
        await new Promise((resolve) => setTimeout(resolve, ANSWER_DELAY_MS));
        await route.continue();
      },
    );
  const expectPlace = async (
    page: Page,
    path: string,
    search: Readonly<Record<string, string>>,
  ) => {
    await expect(tile(page, "")).not.toHaveCount(0);
    await expect(page).toHaveURL((url) => url.pathname === path);
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(
      search,
    );
  };

  for (const { what, act, path, search } of nextSteps) {
    test(`${what} keeps the product`, async ({ page }) => {
      await openScreen(page, "/stats/overview", "統計");
      await delayNumbers(page);

      // 選択欄の表示が替わるのを待たない。
      await products(page).click();
      await page.getByRole("option", { name: "未定", exact: true }).click();
      await act(page);

      await expectPlace(page, path, search);
      await expect(products(page)).toHaveText("未定");
    });
  }

  test("choosing a period keeps the tab that was just pressed", async ({
    page,
  }) => {
    await openScreen(page, "/stats/overview?product=none", "統計");
    // 「品質」は、監査の数を待つ間、前のタブを描いたままにする。
    await page.route("**/api/audit-proposals*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, ANSWER_DELAY_MS));
      await route.continue();
    });

    await tab(page, "品質").click();
    await typeInto(periods(page), "直");

    await expectPlace(page, "/stats/quality", {
      product: "none",
      period: "12w",
    });
    await expect(tab(page, "品質")).toHaveAttribute("aria-current", "page");
  });

  test("coming back to a tab while leaving for the tasks keeps the product", async ({
    page,
  }) => {
    await openScreen(page, "/stats/overview?product=none", "統計");
    await page.route("**/api/work-items*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, ANSWER_DELAY_MS));
      await route.continue();
    });

    await page
      .getByRole("link", { name: "タスク", exact: true })
      .first()
      .click();
    await tab(page, "費用").click();

    await expectPlace(page, "/stats/costs", { product: "none" });
  });
});

test("a condition without any record shows the empty numbers, not an error", async ({
  page,
}) => {
  await openScreen(
    page,
    `/stats/overview?product=${GONE_PRODUCT}&repository=acme%2Fnowhere`,
    "統計",
  );

  await expect(products(page)).toHaveText("削除したプロダクト");
  await expect(repositories(page)).toHaveText("acme/nowhere");
  await expect(tile(page, "マージした PR")).toHaveAccessibleName(
    "マージした PR 0 閉じた PR 0",
  );
  await expect(tile(page, "人の手を入れずにマージ")).toHaveAccessibleName(
    "人の手を入れずにマージ —",
  );
  await expect(
    page.getByText("この期間に終わった PR はありません。"),
  ).toBeVisible();
  await tab(page, "失敗").click();
  await expect(
    page.getByText("この期間に止まった実行はありません。").first(),
  ).toBeVisible();
});

test("values that cannot be read fall back to the whole factory", async ({
  page,
}) => {
  await openScreen(
    page,
    `/stats/overview?product=bogus&repository=${"a".repeat(201)}`,
    "統計",
  );

  await expect(products(page)).toHaveText("すべてのプロダクト");
  await expect(repositories(page)).toHaveText("すべてのリポジトリ");
  await expect(page).toHaveURL((url) => url.search === "");
  await expect(tile(page, "マージした PR")).toBeVisible();
});

test("a narrow screen is narrowed and widened with the keyboard alone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openScreen(page, "/stats/overview", "統計");

  await repositories(page).focus();
  await page.keyboard.press("Enter");
  await chooseEnd(page, "End");
  await expect(repositories(page)).toBeFocused();
  await expect(repositories(page)).not.toHaveText("すべてのリポジトリ");
  await page.keyboard.press("Shift+Tab");
  await expect(products(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await chooseEnd(page, "End");
  await expect(products(page)).toHaveText("未定");
  await expect(products(page)).toBeFocused();
  expect(await findViolations(page)).toEqual([]);
  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement;
    return root === null ? Number.NaN : root.scrollWidth - root.clientWidth;
  });
  expect(overflow).toBe(0);

  await page.keyboard.press("Enter");
  await chooseEnd(page, "Home");
  await expect(products(page)).toHaveText("すべてのプロダクト");
});

test.describe("when a list cannot be read", () => {
  test.use({
    allowedErrors: {
      patterns: [
        {
          text: /status of 400/,
          url: /\/api\/(?:run-repositories|products)$/,
        },
      ],
    },
  });

  test("the numbers stand without the list of the recorded repositories", async ({
    page,
  }) => {
    await page.route("**/api/run-repositories", (route) =>
      route.fulfill({ status: 400, json: {} }),
    );
    await openScreen(page, "/stats/overview?repository=acme%2Fnowhere", "統計");

    await expect(tile(page, "マージした PR")).toBeVisible();
    await repositories(page).click();
    await expect(page.getByRole("option", { name: REPOSITORY })).toBeVisible();
    await expect(
      page.getByRole("option", { name: "acme/nowhere" }),
    ).toHaveAttribute("aria-selected", "true");
  });

  test("a product is not called deleted while the products are unknown, and gets its name once they are read", async ({
    page,
  }) => {
    await openScreen(page, "/stats/overview", "統計");
    await choose(page, products(page), PRODUCT);
    const path = `/stats/overview?product=${productIdIn(page)}`;
    await page.route("**/api/products", (route) =>
      route.fulfill({ status: 400, json: {} }),
    );
    await openScreen(page, path, "統計");
    await expect(products(page)).toHaveText("名前を読めないプロダクト");

    await page.unroute("**/api/products");
    // タブに戻ったときの読み直しを起こす。
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange")),
    );
    await expect(products(page)).toHaveText(PRODUCT);
  });
});
