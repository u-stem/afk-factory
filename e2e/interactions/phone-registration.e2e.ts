/**
 * スマホの登録を、Mac の画面とスマホの画面の両方から、最初から最後まで確かめる。
 *
 * サーバーは、テストごとに自分のものを起こす。登録は、サーバーに1つしか受け付けられないためである。
 * Tailscale は偽物で、スマホからの要求は、中継(`e2e/phone-relay.ts`)がサーバーへ渡す。
 * 決まりの SSOT は docs/ui/phones.md にある。
 */

import type { IsolatedServer } from "@e2e/isolated-server";
import { startPhoneRelay } from "@e2e/phone-relay";
import { expect as baseExpect, pipelineTest } from "@e2e/pipeline/fixtures";
import type { Browser, Page } from "@playwright/test";
import { FAKE_TAILSCALE } from "@tools/fakes/fakes";

import { openScreen } from "./screen";

const test = pipelineTest({});
const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 60_000 });

const PHONE = { width: 390, height: 844 };

// 画面に出たコマンドを、利用者の代わりに流す。管理者の権限は、偽の tailscale には要らない。
async function connectTailscale(page: Page): Promise<string> {
  const shown = page.getByText(/^sudo .* serve --bg unix:/);
  const [, command = "", ...args] = ((await shown.textContent()) ?? "").split(
    " ",
  );
  expect(Bun.spawnSync([command, ...args]).exitCode).toBe(0);
  return (args.at(-1) ?? "").replace(/^unix:/, "");
}

// Mac の設定で登録を始めて、スマホの画面を開く。
async function startOnBoth(
  factory: IsolatedServer,
  mac: Page,
  browser: Browser,
) {
  await openScreen(mac, `${factory.url}/settings/phones`, "設定");
  const socket = await connectTailscale(mac);
  const relay = startPhoneRelay(socket, FAKE_TAILSCALE);
  await mac.getByRole("button", { name: "登録を始める" }).click();
  await expect(
    mac.getByRole("img", { name: "スマホで開く画面の QR コード" }),
  ).toBeVisible();
  const context = await browser.newContext({ viewport: PHONE });
  const phone = await context.newPage();
  await phone.goto(relay.url);
  return {
    phone,
    close: async () => {
      await context.close();
      await relay.stop();
    },
  };
}

test("a phone gets in after the Mac allowed its number, and is out at once when it is removed", async ({
  factory,
  page,
  browser,
}) => {
  const { phone, close } = await startOnBoth(factory, page, browser);
  try {
    await expect(
      phone.getByRole("heading", { name: "Mac で許可してください" }),
    ).toBeFocused();
    const number = (await phone.getByText(/^\d{4}$/).textContent()) ?? "";
    await expect(page.getByText(number, { exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: /QR/ })).toHaveCount(0);

    await page.getByRole("button", { name: `${number} を許可` }).click();
    await expect(
      phone.getByRole("heading", { level: 1, name: "作業項目" }),
    ).toBeVisible();
    await expect(
      page.getByRole("list", { name: "登録したスマホ" }),
    ).toContainText("最後に使った日時");

    await page.getByRole("button", { name: /を外す$/ }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "外す" })
      .click();
    await expect(
      page.getByRole("list", { name: "登録したスマホ" }),
    ).toHaveCount(0);
    await expect(
      phone.getByRole("heading", { name: "このスマホは登録されていません" }),
    ).toBeVisible();
  } finally {
    await close();
  }
});

test("a refused phone is told, and can ask again", async ({
  factory,
  page,
  browser,
}) => {
  const { phone, close } = await startOnBoth(factory, page, browser);
  try {
    await page.getByRole("button", { name: /を断る$/ }).click();
    await expect(
      phone.getByRole("heading", { name: "登録できませんでした" }),
    ).toBeVisible();

    await phone.getByRole("button", { name: "もう一度試す" }).click();
    await expect(phone.getByText(/^\d{4}$/)).toBeVisible();

    await page.getByRole("button", { name: "受け付けをやめる" }).click();
    await expect(
      phone.getByRole("heading", { name: "登録できませんでした" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "登録を始める" }),
    ).toBeVisible();
  } finally {
    await close();
  }
});
