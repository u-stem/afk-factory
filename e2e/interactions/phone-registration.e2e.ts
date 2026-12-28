/**
 * スマホの登録を、Mac の画面とスマホの画面の両方から、最初から最後まで確かめる。
 *
 * サーバーは、テストごとに自分のものを起こす。登録は、サーバーに1つしか受け付けられないためである。
 * Tailscale は偽物で、スマホからの要求は、中継(`e2e/phone-relay.ts`)がサーバーへ渡す。
 * 決まりの SSOT は docs/ui/phones.md にある。
 */

import { expect as baseExpect, pipelineTest } from "@e2e/pipeline/fixtures";

import { startOnBoth } from "./phone";

const test = pipelineTest({});
const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 60_000 });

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
