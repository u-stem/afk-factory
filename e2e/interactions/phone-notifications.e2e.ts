/**
 * デバイスの設定の画面で、通知を入れて切る操作を確かめる。
 *
 * 通知の受け取りを作る口は、偽物に替える。本物は、ブラウザの会社のサーバーにつなぐためである。
 * 試しの通知を頼む要求だけは、サーバーの代わりに答える。サーバーに届くと、Apple へつなぎに行くためである。
 * ほかの要求は、サーバーに届く。
 * 決まりの SSOT は docs/ui/devices.md の「通知」にある。
 */

import { createECDH } from "node:crypto";

import { expect as baseExpect, pipelineTest } from "@e2e/pipeline/fixtures";
import type { Locator, Page } from "@playwright/test";

import { openRegisteredPhone } from "./phone";

// サーバーが作った画面を、デバイスの入口が配れることも、ここで確かめる。ほかのテストは、作り終えた画面を受け取るため。
const test = pipelineTest({ showcase: true, buildsClient: true });
const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 60_000 });

const LABEL = "このデバイスで通知を受け取る";

type Saved = { readonly endpoint: string; readonly trial: boolean };

// 端末の許可、通知の出し入れ、受け取りを作る口を、偽物に替える。偽物の様子は、読み込み直しても残る。
async function fakePushManager(phone: Page): Promise<void> {
  const receiver = createECDH("prime256v1");
  receiver.generateKeys();
  await phone.addInitScript((p256dh) => {
    // 画面のないブラウザでは、許可を与えても、いつも拒否と答えるため。
    Object.defineProperty(Notification, "permission", {
      get: () => localStorage.getItem("fake-permission") ?? "default",
    });
    Notification.requestPermission = async () => {
      // 押した操作の中でなければ、iPhone は確認を出さない。
      const { isActive } = navigator.userActivation;
      localStorage.setItem("fake-permission", isActive ? "granted" : "denied");
      return isActive ? "granted" : "denied";
    };
    // Mac の画面なら、見ていないとみなして、通知を出す。デバイスでは、画面から出してはいけない。
    document.hasFocus = () => false;
    ServiceWorkerRegistration.prototype.showNotification = async (title) => {
      localStorage.setItem("fake-shown", title);
    };
    ServiceWorkerRegistration.prototype.getNotifications = async () => {
      const settled = new Notification("解けた通知", { tag: "settled" });
      settled.close = () => localStorage.setItem("fake-closed", "yes");
      return [settled];
    };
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

// トーストが下から滑り込んで、止まるまで待つ。
// 動いている間に入切を押すと、押す途中でトーストが上に重なり、押したことにならない。止まっていれば、Playwright が、重ならない所まで流してから押す。
async function waitForToast(toast: Locator): Promise<void> {
  await expect(toast).toHaveAttribute("data-mounted", "true");
  await toast.evaluate((item) =>
    Promise.all(item.getAnimations().map(({ finished }) => finished)),
  );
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
      await waitForToast(
        phone
          .getByRole("listitem")
          .filter({ hasText: "Apple に通知を渡せませんでした" }),
      );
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

    await test.step("the open screen shows nothing itself, and closes what is settled", async () => {
      const stored = (name: string) =>
        phone.evaluate((key) => localStorage.getItem(key), name);
      await expect.poll(() => stored("notifications-handled")).not.toBeNull();
      await expect.poll(() => stored("fake-closed")).toBe("yes");
      expect(await stored("fake-shown")).toBeNull();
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
      expect(
        await phone.evaluate(() => localStorage.getItem("fake-push")),
      ).toBeNull();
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
      /端末の設定の「通知」で、このアプリを許可してください/,
    );
  } finally {
    await close();
  }
});
