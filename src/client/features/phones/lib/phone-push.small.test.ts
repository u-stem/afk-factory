import { describe, expect, test } from "bun:test";

import type { SaveTargetResult } from "@/client/features/phones/api/phone-notifications-api";
import {
  createPhonePushSwitch,
  type PushEntry,
  pushUnavailableReason,
} from "@/client/features/phones/lib/phone-push";

// `-` と `_` を含む鍵にする。ブラウザの `btoa` は、`+` と `/` で返すためである。
const KEY = "-_-_";
const KEY_BYTES = [251, 255, 191];
const OTHER_KEY = "AAAA";
const TARGET = { p256dh: "public", auth: "auth" };

function setUp(
  options: {
    key?: string | null;
    saved?: SaveTargetResult;
    /** 今ある受け取りを作った鍵。null は、ブラウザが鍵を教えないこと。省くと、受け取りがない。 */
    current?: readonly number[] | null;
    noEntry?: boolean;
    refuses?: boolean;
    malformed?: boolean;
  } = {},
) {
  const log: string[] = [];
  const subscriptionOf = (
    name: string,
    key: readonly number[] | null,
  ): Awaited<ReturnType<PushEntry["subscribe"]>> => ({
    options: {
      applicationServerKey: key === null ? null : new Uint8Array(key).buffer,
    },
    toJSON: () =>
      options.malformed === true
        ? { endpoint: null }
        : { endpoint: `https://web.push.apple.com/${name}`, keys: TARGET },
    unsubscribe: async () => {
      log.push(`unsubscribe ${name}`);
      current = null;
      return true;
    },
  });
  let current =
    options.current === undefined
      ? null
      : subscriptionOf("old", options.current);
  const entry: PushEntry = {
    getSubscription: async () => current,
    subscribe: async ({ applicationServerKey }) => {
      if (options.refuses === true) throw new Error("NotAllowedError");
      log.push(`subscribe ${[...applicationServerKey].join(",")}`);
      current = subscriptionOf("new", [...applicationServerKey]);
      return current;
    },
  };
  const toggle = createPhonePushSwitch({
    entry: async () => (options.noEntry === true ? null : entry),
    fetchKey: async () => (options.key === undefined ? KEY : options.key),
    save: async ({ endpoint, p256dh, auth }, trial) => {
      log.push(
        `save ${endpoint.split("/").at(-1)} ${p256dh} ${auth} trial:${trial}`,
      );
      return options.saved ?? "ok";
    },
    clear: async () => {
      log.push("clear");
    },
  });
  return { toggle, log };
}

describe("turning the notifications on", () => {
  test("makes an address with the key of the Mac and asks for a trial", async () => {
    const { toggle, log } = setUp();
    const failure = await toggle.turnOn();

    expect([failure, log]).toEqual([
      null,
      [`subscribe ${KEY_BYTES.join(",")}`, "save new public auth trial:true"],
    ]);
  });

  test.each(["undelivered", "refused", "unreachable"] as const)(
    "takes everything back when the Mac answers %s",
    async (saved) => {
      const { toggle, log } = setUp({ saved });
      const failure = await toggle.turnOn();

      expect([failure, log.slice(-2)]).toEqual([
        saved,
        ["clear", "unsubscribe new"],
      ]);
    },
  );

  test("tells when the Mac does not give its key", async () => {
    expect(await setUp({ key: null }).toggle.turnOn()).toBe("unreachable");
  });

  test.each([
    ["has no way to receive them", { noEntry: true }],
    ["refuses to receive them", { refuses: true }],
    ["gives an address without keys", { malformed: true }],
  ])("tells when the browser %s", async (_case, options) => {
    expect(await setUp(options).toggle.turnOn()).toBe("unsupported");
  });
});

describe("opening the app again", () => {
  test("sends the same address without a trial", async () => {
    const { toggle, log } = setUp({ current: KEY_BYTES });
    await toggle.renew();

    expect(log).toEqual(["save old public auth trial:false"]);
  });

  test("makes a new address when the old one vanished", async () => {
    const { toggle, log } = setUp();
    await toggle.renew();

    expect(log).toEqual([
      `subscribe ${KEY_BYTES.join(",")}`,
      "save new public auth trial:false",
    ]);
  });

  test("makes a new address when the key of the Mac changed", async () => {
    const { toggle, log } = setUp({ current: KEY_BYTES, key: OTHER_KEY });
    await toggle.renew();

    expect(log).toEqual([
      "unsubscribe old",
      "subscribe 0,0,0",
      "save new public auth trial:false",
    ]);
  });

  test("keeps the address when the browser does not tell its key", async () => {
    const { toggle, log } = setUp({ current: null });
    await toggle.renew();

    expect(log).toEqual(["save old public auth trial:false"]);
  });

  test("keeps the address when the Mac cannot be reached", async () => {
    const { toggle, log } = setUp({
      current: KEY_BYTES,
      saved: "unreachable",
    });
    await toggle.renew();

    expect(log).toEqual(["save old public auth trial:false"]);
  });
});

describe("turning the notifications off", () => {
  test("tells the Mac first, then drops the address", async () => {
    const { toggle, log } = setUp({ current: KEY_BYTES });
    await toggle.turnOff();

    expect(log).toEqual(["clear", "unsubscribe old"]);
  });

  test("tells the Mac even when the browser has no address", async () => {
    const { toggle, log } = setUp({ noEntry: true });
    await toggle.turnOff();

    expect(log).toEqual(["clear"]);
  });

  test("does not throw when the browser fails", async () => {
    const toggle = createPhonePushSwitch({
      entry: async () => {
        throw new Error("InvalidStateError");
      },
      fetchKey: async () => KEY,
      save: async () => "ok",
      clear: async () => undefined,
    });

    expect(await toggle.turnOff()).toBeUndefined();
  });
});

describe("pushUnavailableReason", () => {
  test.each([
    [
      "an app that may ask",
      { supported: true, apple: true, permission: "default" },
      undefined,
    ],
    [
      "an app that is allowed",
      { supported: true, apple: true, permission: "granted" },
      undefined,
    ],
    [
      "a tab of an iPhone",
      { supported: false, apple: true, permission: "denied" },
      "ホーム画面に足したアプリから開くと、入れられます。",
    ],
    [
      "another browser without notifications",
      { supported: false, apple: false, permission: "denied" },
      "このブラウザは通知に対応していません。",
    ],
    [
      "a phone that refused",
      { supported: true, apple: true, permission: "denied" },
      "通知が許可されていません。端末の設定の「通知」で AFK Factory を許可してください。",
    ],
  ] as const)("tells what to do on %s", (_case, device, reason) => {
    expect(pushUnavailableReason(device)).toBe(reason);
  });
});
