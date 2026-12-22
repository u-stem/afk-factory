/**
 * アクセスキーのないブラウザがサインインの画面になり、開いたタブがサインインすると、元の画面もアプリになることを確かめる。
 * 鍵の使えなくなった画面と、`localhost` で開いた画面の動きも確かめる。
 *
 * 鍵を持たない状態から始めるので、共有のサーバーは使わず、テストごとに自分のサーバーを起こす(docs/development/e2e.md)。
 * サーバーがブラウザを開く代わりに、偽の `open` が、開く URL をファイルに残す。テストは、その URL を新しいタブで開く。
 * 決まりの SSOT は docs/ui/sign-in.md にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import type { Page } from "@playwright/test";

import { ACCESS_KEY_STORAGE_KEY } from "@/client/lib/access-key";

const test = pipelineTest({ showcase: false });
// 鍵を持たないブラウザから始める。
test.use({ storageState: { cookies: [], origins: [] } });

const signInHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "サインインしてください" });
const appHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "作業項目" });
const storedKey = (page: Page) =>
  page.evaluate((name) => localStorage.getItem(name), ACCESS_KEY_STORAGE_KEY);

test("pressing the button opens a tab that signs in, and the first tab follows", async ({
  factory,
  page,
}) => {
  await page.goto(factory.url);
  await expect(signInHeading(page)).toBeVisible();

  await page.getByRole("button", { name: "サインイン" }).click();
  await expect(
    page.getByText("この画面は自動で切り替わります。"),
  ).toBeVisible();

  const opened = async () => {
    const file = Bun.file(factory.fakes.openedUrls);
    return (await file.exists()) ? (await file.text()).trim() : "";
  };
  await expect.poll(opened).toContain("#sign-in=");

  const tab = await page.context().newPage();
  await tab.goto(await opened());
  await expect(appHeading(tab)).toBeVisible();
  // 番号は、アドレス欄に残さない。
  expect(new URL(tab.url()).hash).toBe("");
  expect(await storedKey(tab)).toBe(factory.accessKey);

  // 押した側のタブは、`storage` の知らせで、読み込み直してアプリになる。
  await expect(appHeading(page)).toBeVisible();
});

test("a key that the server does not accept leads to the sign-in screen and is dropped", async ({
  factory,
  page,
}) => {
  await page.goto(factory.url);
  await expect(signInHeading(page)).toBeVisible();
  await page.evaluate(([name, key]) => localStorage.setItem(name, key), [
    ACCESS_KEY_STORAGE_KEY,
    "x".repeat(43),
  ] as const);

  await page.reload();

  await expect(signInHeading(page)).toBeVisible();
  expect(await storedKey(page)).toBeNull();
  await expect(appHeading(page)).toHaveCount(0);
});

test("an open app switches to the sign-in screen when its key stops working, and stops reading", async ({
  factory,
  page,
}) => {
  // 画面の定期の読み直しを、待たずに起こすため、時計を置き換える。
  await page.clock.install();
  await page.goto(factory.url);
  await page.evaluate(([name, key]) => localStorage.setItem(name, key), [
    ACCESS_KEY_STORAGE_KEY,
    factory.accessKey,
  ] as const);
  await page.reload();
  await expect(appHeading(page)).toBeVisible();
  const requests: string[] = [];
  page.on("request", (request) =>
    requests.push(new URL(request.url()).pathname),
  );
  // 開いているアプリは、時間がたつと読み直す。この後の「読まない」が、当たり前に通らないことを、先に確かめる。
  await page.clock.runFor("02:00");
  await expect.poll(() => requests.length).toBeGreaterThan(0);

  await page.evaluate(([name, key]) => localStorage.setItem(name, key), [
    ACCESS_KEY_STORAGE_KEY,
    "x".repeat(43),
  ] as const);
  await page.getByRole("link", { name: "統計" }).click();

  await expect(signInHeading(page)).toBeVisible();
  requests.length = 0;
  // タブが見える状態に戻ったときの読み直しも、アプリと一緒に止まる。
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await page.clock.runFor("02:00");
  // 要求の知らせは、出た順に届く。目印の要求が届けば、それより前の要求は、すべて届いている。
  const marker = page.waitForRequest((request) =>
    request.url().endsWith("/marker"),
  );
  await page.evaluate(() => fetch("/marker"));
  await marker;
  expect(requests).toEqual(["/marker"]);
});

test("a screen opened at localhost moves to the loopback address", async ({
  factory,
  page,
}) => {
  const { port } = new URL(factory.url);

  await page.goto(`http://localhost:${port}/`);

  await expect(page).toHaveURL(factory.url);
  await expect(signInHeading(page)).toBeVisible();
});
