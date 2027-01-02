/**
 * 統計の数字を待つ間の見え方と、押す前に読み始めることを確かめる。
 *
 * 数字の応答は、ブラウザの側で止めて、テストの決めた時に返す。
 * 決まりの SSOT は docs/ui/principles.md の「ちらつかせない」と、docs/ui/stats.md の「場所」にある。
 */

import { findViolations } from "@e2e/accessibility";
import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

const NUMBERS = "/api/metrics";
const AUDITS = "/api/audit-proposals";

// 統計の数字の応答を止める口。`release` を呼ぶと、止めた分も、その後の分も、返るようになる。`refuse` を呼ぶと、断る。
// `path` は、止める応答のパスの先頭である。
async function holdNumbers(page: Page, path = NUMBERS) {
  const asked: string[] = [];
  const answer = Promise.withResolvers<"release" | "refuse">();
  await page.route(
    (url) => url.pathname.startsWith(path),
    async (route) => {
      asked.push(new URL(route.request().url()).pathname);
      await ((await answer.promise) === "release"
        ? route.continue()
        : route.fulfill({ status: 400, json: {} }));
    },
  );
  return {
    asked,
    release: () => answer.resolve("release"),
    refuse: () => answer.resolve("refuse"),
  };
}

const waiting = (page: Page) =>
  page.getByRole("progressbar", { name: "読み込み中" });
const sidebarLink = (page: Page, name: string) =>
  page
    .locator('[data-slot="sidebar"]')
    .getByRole("link", { name, exact: true });
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const firstNumber = (page: Page) =>
  page.getByRole("radio", { name: /^マージした PR / });

const anyNumber = (page: Page) =>
  page.getByRole("main").getByRole("radio").first();
const errorPage = (page: Page) => page.getByText("問題が発生しました");
const openTab = (page: Page, name: string) =>
  page.getByRole("link", { name, exact: true }).click();

// 周期の読み直しを止める。見本には動いている作業があり、数秒ごとに読み直すので、押して読み直したことと見分けられない。
// 隠れたタブでは読み直さない(`useLivePolling`)ので、隠れたことにする。
async function stopPolling(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { get: () => true });
  });
}

// 本文に出たものを、替わるたびに、呼んだ時から順に残す。短い間だけ出るものは、後から見るのでは間に合わないため。
// 同時に出たものは「+」でつなぎ、どれも出ていなければ「nothing」にする。
async function recordBody(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = [];
    const look = () => {
      const main = document.querySelector("main");
      const shown = Object.entries({
        skeleton: main?.querySelector('[role="progressbar"]') != null,
        numbers: main?.querySelector('[role="radio"]') != null,
        error: main?.textContent?.includes("問題が発生しました") === true,
      })
        .filter(([, isShown]) => isShown)
        .map(([name]) => name);
      const now = shown.join("+") || "nothing";
      if (now !== seen.at(-1)) seen.push(now);
    };
    look();
    new MutationObserver(look).observe(document.body, {
      childList: true,
      subtree: true,
    });
    Object.assign(window, { seenBody: seen });
  });
  return () => page.evaluate((): unknown => Reflect.get(window, "seenBody"));
}

test("a long wait shows the frame of the statistics first, then the numbers", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const numbers = await holdNumbers(page);

  await sidebarLink(page, "統計").click();

  await expect(heading(page)).toHaveText("統計");
  await expect(waiting(page)).toHaveCount(1);
  await expect(sidebarLink(page, "統計")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(sidebarLink(page, "タスク")).not.toHaveAttribute("aria-current");
  await expect(firstNumber(page)).toHaveCount(0);
  expect(await findViolations(page)).toEqual([]);

  numbers.release();

  await expect(firstNumber(page)).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
  await expect(heading(page)).toBeFocused();
});

test("a quick answer opens the statistics without any sign of waiting", async ({
  page,
}) => {
  await page.clock.install();
  await openScreen(page, "/", "タスク");
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.querySelector('[role="progressbar"]') !== null) {
        document.documentElement.dataset["sawWaiting"] = "";
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  // 時計を止めて、待ちの長さを 0 にする。混んだ CI で、応答が遅れても変わらないようにするため。
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);

  await sidebarLink(page, "統計").click();

  await expect(firstNumber(page)).toBeVisible();
  await expect(page.locator("html[data-saw-waiting]")).toHaveCount(0);
});

test("the numbers take the place of the skeleton without moving anything", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const numbers = await holdNumbers(page);
  await sidebarLink(page, "統計").click();
  await expect(waiting(page)).toBeVisible();
  // 骨組みの中身は読み上げに出さないので、役割ではなく、文字で探す。
  const placesOf = async () => {
    const main = page.getByRole("main");
    return Promise.all(
      ["マージした PR", "日ごとの推移", "調査と監査", "予期しない停止"].map(
        async (text) => (await main.getByText(text).first().boundingBox())?.y,
      ),
    );
  };
  const before = await placesOf();

  numbers.release();
  await expect(firstNumber(page)).toBeVisible();

  expect(await placesOf()).toEqual(before);
});

test("the numbers come in the same step as the skeleton leaves", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const numbers = await holdNumbers(page);
  await sidebarLink(page, "統計").click();
  await expect(waiting(page)).toBeVisible();
  const seen = await recordBody(page);

  numbers.release();
  await expect(firstNumber(page)).toBeVisible();

  expect(await seen()).toEqual(["skeleton", "numbers"]);
});

test("the quality comes in the same step as the skeleton leaves", async ({
  page,
}) => {
  await openScreen(page, "/stats/overview", "統計");
  const audits = await holdNumbers(page, AUDITS);
  await openTab(page, "品質");
  await expect(waiting(page)).toBeVisible();
  const seen = await recordBody(page);

  audits.release();
  await expect(anyNumber(page)).toBeVisible();

  expect(await seen()).toEqual(["skeleton", "numbers"]);
});

test("pointing at the link reads the numbers, and pressing it does not read them again", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const numbers = await holdNumbers(page);

  await sidebarLink(page, "統計").hover();
  await expect.poll(() => numbers.asked.length).toBe(2);
  await sidebarLink(page, "統計").click();
  await expect(waiting(page)).toBeVisible();
  numbers.release();

  await expect(firstNumber(page)).toBeVisible();
  expect(numbers.asked).toHaveLength(2);
});

test("choosing another period keeps the frame and the focus on the choice", async ({
  page,
}) => {
  await openScreen(page, "/stats/overview", "統計");
  await expect(firstNumber(page)).toBeVisible();
  const numbers = await holdNumbers(page);
  const period = page.getByRole("combobox", { name: "期間" });

  await period.click();
  await page.getByRole("option", { name: "直近7日" }).click();

  await expect(waiting(page)).toBeVisible();
  await expect(period).toHaveText("直近7日");
  await expect(period).toBeFocused();
  numbers.release();
  await expect(firstNumber(page)).toBeVisible();
  await expect(period).toBeFocused();
});

test.describe("when the numbers cannot be read", () => {
  test.use({
    allowedErrors: {
      patterns: [
        { text: /status of 400/, url: /\/api\/(?:metrics|audit-proposals)/ },
        { text: /net::ERR_FAILED/, url: /\/api\// },
        { text: /^(?:RequestFailure|ServerUnreachable): /, url: /./ },
      ],
    },
  });

  test("the page of the error stands alone, without the frame", async ({
    page,
  }) => {
    await openScreen(page, "/", "タスク");
    await page.route(
      (url) => url.pathname.startsWith("/api/metrics"),
      (route) => route.fulfill({ status: 400, json: {} }),
    );

    await sidebarLink(page, "統計").click();

    await expect(heading(page)).toHaveText("問題が発生しました");
    await expect(heading(page)).toHaveCount(1);
  });

  // 読めなかったときに、エラーの画面を出すもの。
  const FAILURES = [
    {
      what: "the numbers",
      path: NUMBERS,
      open: async (page: Page) => {
        await openScreen(page, "/", "タスク");
        return () => sidebarLink(page, "統計").click();
      },
    },
    {
      what: "the audits",
      path: AUDITS,
      open: async (page: Page) => {
        await openScreen(page, "/stats/overview", "統計");
        return () => openTab(page, "品質");
      },
    },
  ];
  for (const { what, path, open } of FAILURES) {
    // 読めずに、エラーの画面が出たところまで進める。この後の応答は、返した口で決める。
    const fail = async (page: Page) => {
      const move = await open(page);
      const failing = await holdNumbers(page, path);
      failing.refuse();
      await move();
      await expect(errorPage(page)).toBeVisible();
      return holdNumbers(page, path);
    };

    test(`the error of ${what} comes in the same step as the skeleton leaves`, async ({
      page,
    }) => {
      const move = await open(page);
      const answers = await holdNumbers(page, path);
      await move();
      await expect(waiting(page)).toBeVisible();
      const seen = await recordBody(page);

      answers.refuse();
      await expect(errorPage(page)).toBeVisible();

      expect(await seen()).toEqual(["skeleton", "error"]);
    });

    test(`a reload behind the error of ${what} keeps the error until the answer comes`, async ({
      page,
    }) => {
      const answers = await fail(page);
      const seen = await recordBody(page);

      // タブに戻ったときの読み直しを起こす。
      await page.evaluate(() =>
        document.dispatchEvent(new Event("visibilitychange")),
      );
      await expect.poll(() => answers.asked.length).toBeGreaterThan(0);
      answers.release();
      await expect(anyNumber(page)).toBeVisible();

      expect(await seen()).toEqual(["error", "numbers"]);
    });

    test(`the button on the error of ${what} waits in the skeleton`, async ({
      page,
    }) => {
      const answers = await fail(page);
      const seen = await recordBody(page);

      await page.getByRole("button", { name: "再読み込み" }).click();
      await expect(waiting(page)).toBeVisible();
      answers.release();
      await expect(anyNumber(page)).toBeVisible();

      expect(await seen()).toEqual(["error", "skeleton", "numbers"]);
    });
  }

  test("moving inside the statistics after the numbers failed reads them again", async ({
    page,
  }) => {
    await openScreen(page, "/", "タスク");
    await stopPolling(page);
    (await holdNumbers(page)).refuse();
    await sidebarLink(page, "統計").click();
    await expect(errorPage(page)).toBeVisible();
    (await holdNumbers(page)).release();

    // 枠とタブは出ていないので、上の知らせから、「失敗」のタブへ移る。
    await page.getByRole("link", { name: "内訳を開く" }).click();

    await expect(anyNumber(page)).toBeVisible();
  });

  test("pressing the link after the reading ahead failed does not show the old error", async ({
    page,
  }) => {
    await openScreen(page, "/", "タスク");
    await stopPolling(page);
    (await holdNumbers(page)).refuse();
    const refused = page.waitForResponse((response) =>
      response.url().includes(NUMBERS),
    );
    await sidebarLink(page, "統計").hover();
    await (await refused).finished();
    const numbers = await holdNumbers(page);
    const seen = await recordBody(page);

    await sidebarLink(page, "統計").click();
    await expect(waiting(page)).toBeVisible();
    numbers.release();
    await expect(firstNumber(page)).toBeVisible();

    expect(await seen()).toEqual(["nothing", "skeleton", "numbers"]);
  });

  test("coming back to the tab that failed does not show the old error", async ({
    page,
  }) => {
    await openScreen(page, "/stats/overview", "統計");
    (await holdNumbers(page, AUDITS)).refuse();
    await openTab(page, "品質");
    await expect(errorPage(page)).toBeVisible();
    await openTab(page, "概要");
    await expect(firstNumber(page)).toBeVisible();
    const audits = await holdNumbers(page, AUDITS);
    const seen = await recordBody(page);

    await openTab(page, "品質");
    await expect(waiting(page)).toBeVisible();
    audits.release();
    await expect(anyNumber(page)).toBeVisible();

    expect(await seen()).toEqual(["numbers", "skeleton", "numbers"]);
  });

  test("the skeleton waits while the server is away, and the numbers come by themselves", async ({
    page,
  }) => {
    await openScreen(page, "/", "タスク");
    let away = true;
    await page.route(
      (url) => url.pathname.startsWith("/api/metrics"),
      (route) => (away ? route.abort() : route.continue()),
    );

    await sidebarLink(page, "統計").click();
    await expect(waiting(page)).toBeVisible();
    away = false;

    await expect(firstNumber(page)).toBeVisible();
  });
});
