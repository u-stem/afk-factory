import { afterEach, describe, expect, test } from "bun:test";

import {
  notificationsEffective,
  notificationsSupported,
  requestNotifications,
} from "@/client/lib/notification-support";

afterEach(() => {
  Reflect.deleteProperty(globalThis, "Notification");
  Reflect.deleteProperty(navigator, "serviceWorker");
});

function stubNotification() {
  Object.defineProperty(globalThis, "Notification", {
    value: class {},
    configurable: true,
  });
}

function stubServiceWorker() {
  Object.defineProperty(navigator, "serviceWorker", {
    value: {},
    configurable: true,
  });
}

describe("notificationsSupported", () => {
  test("is true when both the Notification and the service worker APIs exist", () => {
    stubNotification();
    stubServiceWorker();

    expect(notificationsSupported()).toBe(true);
  });

  test("is false without the Notification API", () => {
    stubServiceWorker();

    expect(notificationsSupported()).toBe(false);
  });

  test("is false without the service worker API", () => {
    stubNotification();

    expect(notificationsSupported()).toBe(false);
  });
});

describe("notificationsEffective", () => {
  const ON: Parameters<typeof notificationsEffective>[0] = {
    preference: true,
    supported: true,
    permission: "granted",
  };

  test("is true when on, supported and granted", () => {
    expect(notificationsEffective(ON)).toBe(true);
  });

  const CASES: [string, Partial<typeof ON>][] = [
    ["off", { preference: false }],
    ["unsupported", { supported: false }],
    ["not asked yet", { permission: "default" }],
    ["denied", { permission: "denied" }],
  ];

  test.each(CASES)("is false when %s", (_case, change) => {
    expect(notificationsEffective({ ...ON, ...change })).toBe(false);
  });
});

describe("requestNotifications", () => {
  test("is granted without asking when the permission is already granted", async () => {
    const asked: string[] = [];

    const result = await requestNotifications({
      permission: () => "granted",
      request: async () => {
        asked.push("asked");
        return "granted";
      },
    });

    expect([result, asked]).toEqual(["granted", []]);
  });

  test("asks when the permission is not decided yet", async () => {
    const result = await requestNotifications({
      permission: () => "default",
      request: async () => "granted",
    });

    expect(result).toBe("granted");
  });

  test("is blocked when the user denies the prompt", async () => {
    const result = await requestNotifications({
      permission: () => "default",
      request: async () => "denied",
    });

    expect(result).toBe("blocked");
  });

  test("is blocked when the user dismisses the prompt", async () => {
    const result = await requestNotifications({
      permission: () => "default",
      request: async () => "default",
    });

    expect(result).toBe("blocked");
  });

  test("is blocked without asking when the permission was denied before", async () => {
    const asked: string[] = [];

    const result = await requestNotifications({
      permission: () => "denied",
      request: async () => {
        asked.push("asked");
        return "granted";
      },
    });

    expect([result, asked]).toEqual(["blocked", []]);
  });

  test("is blocked when asking fails", async () => {
    const result = await requestNotifications({
      permission: () => "default",
      request: () => Promise.reject(new Error("not allowed")),
    });

    expect(result).toBe("blocked");
  });
});
