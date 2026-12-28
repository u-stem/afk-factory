/**
 * スマホの設定の画面で、通知を入れて切る操作を確かめる。
 *
 * 通知の受け取りを作る口は、偽物に替える。本物は、ブラウザの会社のサーバーにつなぐためである。
 * 試しの通知を頼む要求だけは、サーバーの代わりに答える。サーバーに届くと、Apple へつなぎに行くためである。
 * ほかの要求は、サーバーに届く。
 * 決まりの SSOT は docs/ui/phones.md の「通知」にある。
 */

import { createECDH } from "node:crypto";

import { expect as baseExpect, pipelineTest } from "@e2e/pipeline/fixtures";
import type { Page } from "@playwright/test";

import { openRegisteredPhone } from "./phone";

const test = pipelineTest({ showcase: true });
const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 60_000 });

const LABEL = "このスマホで通知を受け取る";

type Saved = { readonly endpoint: string; readonly trial: boolean };

// 端末の許可と、受け取りを作る口を、偽物に替える。受け取りは、読み込み直しても残る。
async function fakePushManager(phone: Page): Promise<void> {
  const receiver = createECDH("prime256v1");
  receiver.generateKeys();
  await phone.addInitScript((p256dh) => {
    // 画面のないブラウザでは、許可を与えても、いつも拒否と答えるため。
    Object.defineProperty(Notification, "permission", {
      get: () => "granted",
    });
    const stored = () => {
      const [name, key] = (localStorage.getItem("fake-push") ?? "").split(" ");
      if (name === undefined || key === undefined) return null;
      return {
        options: {
          applicationServerKey: new Uint8Array(key.split(",").map(Number))
            .buffer,
        },
        toJSON: () => ({
          endpoint: `https://web.push.apple.com/${name}`,
          keys: { p256dh, auth: "AAAAAAAAAAAAAAAAAAAAAA" },
        }),
        unsubscribe: async () => {
          localStorage.removeItem("fake-push");
          return true;
        },
      };
    };
    const count = () => Number(localStorage.getItem("fake-push-count") ?? 0);
    Object.defineProperty(window, "pushManager", {
      value: {
        getSubscription: async () => stored(),
        subscribe: async (options: { applicationServerKey: Uint8Array }) => {
          localStorage.setItem("fake-push-count", String(count() + 1));
          localStorage.setItem(
            "fake-push",
            `device-${count()} ${options.applicationServerKey.join(",")}`,
          );
          return stored();
        },
      },
    });
  }, receiver.getPublicKey("base64url"));
}

// 送り先を届ける要求を記録する。試しの通知を頼むものは、`delivers` のとおりに答える。
async function watchSaves(phone: Page, delivers: { now: boolean }) {
  const saves: Saved[] = [];
  await phone.route("**/api/phone/notifications", async (route) => {
    const request = route.request();
    if (request.method() !== "PUT") return route.fallback();
    const { endpoint, trial }: Saved = request.postDataJSON();
    saves.push({ endpoint: endpoint.split("/").at(-1) ?? "", trial });
    if (!trial) return route.fallback();
    return route.fulfill({ json: { delivered: delivers.now } });
  });
  return saves;
}

test("a phone turns its notifications on, keeps them after a reload and turns them off", async ({
  factory,
  page,
  browser,
}) => {
  const { phone, url, close } = await openRegisteredPhone(
    factory,
    page,
    browser,
  );
  const delivers = { now: false };
  try {
    await fakePushManager(phone);
    const saves = await watchSaves(phone, delivers);
    const toggle = phone.getByRole("switch", { name: LABEL });
    const open = async () => {
      await phone.goto(new URL("/settings", url).href);
      await expect(toggle).toBeVisible();
    };

    await test.step("a trial that Apple does not take leaves them off", async () => {
      await open();
      await expect(toggle).not.toBeChecked();
      await toggle.click();
      await expect(
        phone.getByText(/Apple に通知を渡せませんでした/),
      ).toBeVisible();
      await expect(toggle).not.toBeChecked();
    });

    await test.step("a trial that is taken turns them on", async () => {
      delivers.now = true;
      await toggle.click();
      // 見た目は、押したときに替わる。Mac の答えを聞いて、入ったことを覚えるまで待つ。
      await expect
        .poll(() => phone.evaluate(() => localStorage.getItem("notifications")))
        .toBe("on");
      await expect(toggle).toBeChecked();
      expect(saves).toEqual([
        { endpoint: "device-1", trial: true },
        { endpoint: "device-2", trial: true },
      ]);
    });

    await test.step("opening the app again sends the address again", async () => {
      await open();
      await expect(toggle).toBeChecked();
      await expect
        .poll(() => saves.slice(2))
        .toEqual([{ endpoint: "device-2", trial: false }]);
    });

    await test.step("an address that vanished is made again", async () => {
      await phone.evaluate(() => localStorage.removeItem("fake-push"));
      await open();
      await expect
        .poll(() => saves.slice(3))
        .toEqual([{ endpoint: "device-3", trial: false }]);
    });

    await test.step("turning them off tells the Mac", async () => {
      const cleared = phone.waitForResponse(
        (response) =>
          response.request().method() === "DELETE" &&
          new URL(response.url()).pathname === "/api/phone/notifications",
      );
      await toggle.click();
      expect((await cleared).status()).toBe(204);
      await expect(toggle).not.toBeChecked();
      await open();
      await expect(toggle).not.toBeChecked();
      expect(saves).toHaveLength(4);
    });
  } finally {
    await close();
  }
});

test("a phone that does not allow notifications is told where to allow them", async ({
  factory,
  page,
  browser,
}) => {
  const { phone, url, close } = await openRegisteredPhone(
    factory,
    page,
    browser,
  );
  try {
    // 画面のないブラウザは、いつも拒否と答える。
    await phone.goto(new URL("/settings", url).href);
    const toggle = phone.getByRole("switch", { name: LABEL });

    await expect(toggle).toBeDisabled();
    await expect(toggle).toHaveAccessibleDescription(
      /端末の設定の「通知」で AFK Factory を許可してください/,
    );
  } finally {
    await close();
  }
});
