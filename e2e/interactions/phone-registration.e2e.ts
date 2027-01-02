/**
 * デバイスの登録を、Mac の画面とデバイスの画面の両方から、最初から最後まで確かめる。
 *
 * サーバーは、テストごとに自分のものを起こす。登録は、サーバーに1つしか受け付けられないためである。
 * Tailscale は偽物で、デバイスからの要求は、中継(`e2e/phone-relay.ts`)がサーバーへ渡す。
 * 決まりの SSOT は docs/ui/devices.md にある。
 */

import { expect as baseExpect, pipelineTest } from "@e2e/pipeline/fixtures";

import { IPHONE_USER_AGENT, openRegisteredPhone, startOnBoth } from "./phone";

const test = pipelineTest({});
const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 60_000 });

const HANDOVER = (url: string) => new URL("/api/phone/handover", url).href;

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

    // 続けて2回押しても、許可は1回だけ送り、失敗の文を出さない。
    let allowed = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.endsWith("/allow")) allowed += 1;
    });
    await page.getByRole("button", { name: `${number} を許可` }).dblclick();
    await expect(
      phone.getByRole("heading", { level: 1, name: "タスク" }),
    ).toBeVisible();
    await expect(
      page.getByRole("list", { name: "登録したデバイス" }),
    ).toContainText("最後に使った日時");
    await expect(
      page.getByText("できませんでした。もう一度試してください。"),
    ).toHaveCount(0);
    expect(allowed).toBe(1);

    await page.getByRole("button", { name: /を外す$/ }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "外す" })
      .press("Enter");
    await expect(
      page.getByRole("list", { name: "登録したデバイス" }),
    ).toHaveCount(0);
    await expect(
      phone.getByRole("heading", { name: "このデバイスは登録されていません" }),
    ).toBeVisible();
  } finally {
    await close();
  }
});

// iPhone は、ホーム画面に足すときに、cookie だけを写す。ここでは、cookie だけを写した別のブラウザを開いて、同じことをする。
test("an app put on the home screen after the registration opens without registering again", async ({
  factory,
  page,
  browser,
}) => {
  const { phone, url, close } = await openRegisteredPhone(
    factory,
    page,
    browser,
    IPHONE_USER_AGENT,
  );
  const app = await browser.newContext();
  try {
    await expect(async () => {
      expect(await phone.context().cookies(HANDOVER(url))).toHaveLength(1);
    }).toPass();
    await app.addCookies(await phone.context().cookies(HANDOVER(url)));
    const screen = await app.newPage();
    await screen.goto(url);

    await expect(
      screen.getByRole("heading", { level: 1, name: "タスク" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("list", { name: "登録したデバイス" })
        .getByRole("listitem"),
    ).toHaveCount(1);
    // 使った cookie は残さない。画面のコードからも読めない。
    expect(
      (await app.cookies(HANDOVER(url))).map(({ httpOnly }) => httpOnly),
    ).not.toContain(false);
    await screen.reload();
    await expect(
      screen.getByRole("heading", { level: 1, name: "タスク" }),
    ).toBeVisible();
  } finally {
    await app.close();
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
    await page.getByRole("button", { name: /を拒否$/ }).click();
    await expect(
      phone.getByRole("heading", { name: "登録できませんでした" }),
    ).toBeVisible();

    await phone.getByRole("button", { name: "もう一度試す" }).click();
    await expect(phone.getByText(/^\d{4}$/)).toBeVisible();

    await page.getByRole("button", { name: "受け付けを終了" }).click();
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

test("a phone gets the screen compressed, and reaches no other entry of the Mac through its files", async ({
  factory,
  page,
  browser,
}) => {
  const { phone, url, close } = await startOnBoth(factory, page, browser);
  try {
    const files = await phone.evaluate(() =>
      [...document.querySelectorAll("script[src], link[rel=stylesheet]")].map(
        (each) => each.getAttribute("src") ?? each.getAttribute("href") ?? "",
      ),
    );
    const read = (path: string) =>
      fetch(new URL(path, url), {
        headers: { "Accept-Encoding": "br" },
        decompress: false,
      });

    const encodings = await Promise.all(
      files.map(async (path) =>
        (await read(path)).headers.get("Content-Encoding"),
      ),
    );
    expect(encodings).toEqual(["br", "br"]);
    expect((await read("/mcp")).headers.get("Content-Type")).toContain(
      "text/html",
    );
  } finally {
    await close();
  }
});
