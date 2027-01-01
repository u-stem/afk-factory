/**
 * デバイスで、下の帯の「タスク」と「統計」が、前に読めた内容ですぐ開くことを確かめる。
 *
 * サーバーの答えを止めたまま移るので、答えを待つ作りに戻ると、画面が替わらずに落ちる。
 * 決まりの SSOT は docs/ui/principles.md の「前に読めた内容で開く画面」にある。
 */

import { expect as baseExpect, pipelineTest } from "@e2e/pipeline/fixtures";
import type { Page } from "@playwright/test";
import { apiOf } from "@tools/e2e-support/api";

import { openRegisteredPhone } from "./phone";

const test = pipelineTest({ showcase: true });
const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 120_000 });

const titleOf = (phone: Page, name: string) =>
  phone.getByRole("heading", { level: 1, name, exact: true });

// 下の帯の行き先。
const tabOf = (phone: Page, name: string) =>
  phone.getByRole("link", { name, exact: true }).last();

// API の答えを、返した関数を呼ぶまで止める。
async function holdAnswers(phone: Page): Promise<() => void> {
  const gate = Promise.withResolvers<void>();
  await phone.route("**/api/**", async (route) => {
    await gate.promise;
    await route.continue();
  });
  return gate.resolve;
}

// 「統計」を、開く前に読み始めて、数字の答えが2つとも届くまで待つ。
const statsRead = (phone: Page) =>
  Promise.all(
    ["/api/metrics", "/api/metrics/series"].map((path) =>
      phone.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith(path),
      ),
    ),
  );

// 「タスク」を開き直し、まだ開いていない「統計」の数字が届くまで待つ。
// 登録の直後の画面も、「統計」を先に読む。その答えの途中で開き直すと、捨てた答えの終わり(`finished`)は、いつまでも来ない。
// 白紙のページを挟んで、前の画面の要求をなくしてから待つ。
async function openWithStatsRead(phone: Page): Promise<void> {
  const url = phone.url();
  await phone.goto("about:blank");
  const read = statsRead(phone);
  await phone.goto(url);
  for (const response of await read) await response.finished();
  await expect(titleOf(phone, "タスク")).toBeVisible();
}

// 統計の、数字と一緒に出るリンク。見出しは、数字を待つ間も出るので、読めているかの目印にならない。
const numbersOf = (phone: Page) =>
  phone.getByRole("link", { name: "品質を詳しく見る" });

test("the two screens of the bar open at once on a phone, before the server answers", async ({
  factory,
  page,
  browser,
}) => {
  const { phone, close } = await openRegisteredPhone(factory, page, browser);
  try {
    await openWithStatsRead(phone);
    const release = await holdAnswers(phone);
    try {
      await tabOf(phone, "統計").click();
      await expect(titleOf(phone, "統計")).toBeVisible();
      await expect(numbersOf(phone)).toBeVisible();
      await tabOf(phone, "タスク").click();
      await expect(titleOf(phone, "タスク")).toBeVisible();
      await expect(
        phone.getByRole("progressbar", { name: "読み込み中" }),
      ).toHaveCount(0);
    } finally {
      // 止めた答えを返してから閉じる。返さないと、閉じるのを待ち続ける。
      release();
      await phone.unrouteAll({ behavior: "wait" });
    }
  } finally {
    await close();
  }
});

// 触れた時点で読み始めると、その答えが届くまで、移れなくなる。前もって読んだだけで、まだ開いていない画面を、数字を使い回す1分が過ぎた後に押すと起きる。
test("a finger that touches the statistics does not make them wait for the server", async ({
  factory,
  page,
  browser,
}) => {
  const { phone, close } = await openRegisteredPhone(factory, page, browser);
  try {
    // 画面は、読み込んだときの時計を持ち続けるので、開き直す前に差し替える。
    await phone.clock.install();
    await openWithStatsRead(phone);
    await phone.clock.setSystemTime(Date.now() + 2 * 60 * 1000);
    const release = await holdAnswers(phone);
    try {
      await tabOf(phone, "統計").dispatchEvent("touchstart");
      await tabOf(phone, "統計").click();
      await expect(numbersOf(phone)).toBeVisible();
    } finally {
      release();
      await phone.unrouteAll({ behavior: "wait" });
    }
  } finally {
    await close();
  }
});

test("what changed meanwhile comes in without lighting up", async ({
  factory,
  page,
  browser,
}) => {
  const { phone, close } = await openRegisteredPhone(factory, page, browser);
  try {
    // 入った行の地の、入ったときの濃さを控える。光る行は 1、光らない行は 0 で入る。
    await phone.evaluate(() => {
      const lights: string[] = [];
      Object.assign(window, { lights });
      new MutationObserver((records) => {
        for (const node of records.flatMap(({ addedNodes }) => [
          ...addedNodes,
        ])) {
          if (!(node instanceof HTMLElement)) continue;
          if (!node.textContent.includes("デバイスの外で足したタスク"))
            continue;
          const light = node.querySelector<HTMLElement>(
            "[data-slot=row-highlight]",
          );
          if (light !== null) lights.push(light.style.opacity);
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    await tabOf(phone, "統計").click();
    await expect(titleOf(phone, "統計")).toBeVisible();
    const added = await apiOf(factory.url)["work-items"].$post({
      json: {
        title: "デバイスの外で足したタスク",
        description: "",
        kind: "feature",
        productId: null,
        repository: null,
      },
    });
    expect(added.status).toBe(201);

    await tabOf(phone, "タスク").click();
    await expect(
      phone.getByRole("link", { name: "デバイスの外で足したタスク" }),
    ).toBeVisible();

    expect(await phone.evaluate(() => Reflect.get(window, "lights"))).toEqual([
      "0",
    ]);
  } finally {
    await close();
  }
});

test("a change made on the phone is never followed by the old list", async ({
  factory,
  page,
  browser,
}) => {
  const title = "デバイスで削除するタスク";
  const added = await apiOf(factory.url)["work-items"].$post({
    json: {
      title,
      description: "",
      kind: "feature",
      productId: null,
      repository: null,
    },
  });
  expect(added.status).toBe(201);
  const { phone, close } = await openRegisteredPhone(factory, page, browser);
  try {
    const row = phone.getByRole("link", { name: title });
    await row.click();
    await expect(titleOf(phone, title)).toBeVisible();
    await phone.getByRole("button", { name: "その他の操作" }).click();
    await phone.getByRole("menuitem", { name: "削除" }).click();
    await expect(titleOf(phone, "タスク")).toBeVisible();

    // 一覧に戻った描画で、もう消えている。待って消えるのを許すと、前の一覧が一瞬出ても通ってしまう。
    expect(await row.count(), "the deleted row is not drawn again").toBe(0);
  } finally {
    await close();
  }
});
