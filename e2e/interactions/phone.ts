/**
 * デバイスの画面のテストが使う道具。登録は、本物と同じ手順で行う。
 *
 * Tailscale は偽物で、デバイスからの要求は、中継(`e2e/phone-relay.ts`)がサーバーへ渡す。
 */

import { expect as baseExpect } from "@e2e/fixtures";
import type { IsolatedServer } from "@e2e/isolated-server";
import { startPhoneRelay } from "@e2e/phone-relay";
import type { Browser, Page } from "@playwright/test";
import { FAKE_TAILSCALE } from "@tools/fakes/fakes";

import { openScreen } from "./screen";

const PHONE = { width: 390, height: 844 };

// 許可してから一覧が出るまでに、鍵を聞きに行く間隔(2秒)と、画面の読み込み直しが入る。
// 遅い機械では、既定の5秒を超えるので、デバイスのテストと同じ長さだけ待つ。
const expect = baseExpect.configure({ timeout: 15_000 });

// 画面に出たコマンドを、利用者の代わりに流す。管理者の権限は、偽の tailscale には要らない。
async function connectTailscale(page: Page): Promise<string> {
  const shown = page.getByText(/^sudo .* serve --bg unix:/);
  const [, command = "", ...args] = ((await shown.textContent()) ?? "").split(
    " ",
  );
  expect(Bun.spawnSync([command, ...args]).exitCode).toBe(0);
  return (args.at(-1) ?? "").replace(/^unix:/, "");
}

/** iPhone の Safari の名乗り。iPhone だけの動きを確かめるときに渡す。 */
export const IPHONE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";

/** Mac の設定で登録を始めた後の、デバイスの画面。 */
type PhoneScreen = {
  readonly phone: Page;
  /** デバイスの入口の URL。 */
  readonly url: string;
  readonly close: () => Promise<void>;
};

/**
 * Mac の設定で登録を始めて、デバイスの画面を開く。デバイスには、番号が出る。
 *
 * @param factory テストが起こしたサーバー。
 * @param mac Mac の画面。
 * @param browser デバイスの画面を開くブラウザ。Mac とは別の保管場所で開く。
 * @param userAgent デバイスの名乗り。省くと、ブラウザの既定のままである。
 * @returns 番号を出しているデバイスの画面。使い終えたら `close` を呼ぶ。
 */
export async function startOnBoth(
  factory: IsolatedServer,
  mac: Page,
  browser: Browser,
  userAgent?: string,
): Promise<PhoneScreen> {
  await openScreen(mac, `${factory.url}/settings/devices`, "設定");
  const socket = await connectTailscale(mac);
  const relay = startPhoneRelay(socket, FAKE_TAILSCALE);
  await mac.getByRole("button", { name: "登録を始める" }).click();
  await expect(
    mac.getByRole("img", { name: "登録するデバイスで開く画面の QR コード" }),
  ).toBeVisible();
  const context = await browser.newContext({
    viewport: PHONE,
    ...(userAgent !== undefined && { userAgent }),
  });
  const phone = await context.newPage();
  await phone.goto(relay.url);
  return {
    phone,
    url: relay.url,
    close: async () => {
      await context.close();
      await relay.stop();
    },
  };
}

/**
 * デバイスを登録して、タスクの一覧まで進める。
 *
 * @param factory テストが起こしたサーバー。
 * @param mac Mac の画面。
 * @param browser デバイスの画面を開くブラウザ。
 * @param userAgent デバイスの名乗り。省くと、ブラウザの既定のままである。
 * @returns 一覧を出しているデバイスの画面。使い終えたら `close` を呼ぶ。
 */
export async function openRegisteredPhone(
  factory: IsolatedServer,
  mac: Page,
  browser: Browser,
  userAgent?: string,
): Promise<PhoneScreen> {
  const screen = await startOnBoth(factory, mac, browser, userAgent);
  await mac.getByRole("button", { name: /^\d{4} を許可$/ }).click();
  await expect(
    screen.phone.getByRole("heading", { level: 1, name: "タスク" }),
  ).toBeVisible();
  return screen;
}
