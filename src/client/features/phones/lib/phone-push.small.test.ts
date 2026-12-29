import { describe, expect, test } from "bun:test";

import type { SaveTargetResult } from "@/client/features/phones/api/phone-notifications-api";
import {
  createPhonePushSwitch,
  PUSH_CHECK_INTERVAL_MS,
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
    wanted?: boolean;
    noEntry?: boolean;
    refuses?: boolean;
    malformed?: boolean;
  } = {},
) {
  const state = {
    now: 1_000_000,
    wanted: options.wanted ?? false,
    saved: options.saved ?? "ok",
    key: options.key === undefined ? KEY : options.key,
    whileSaving: async () => {},
    whileClearing: async () => {},
  };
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
    fetchKey: async () => state.key,
    save: async ({ endpoint, p256dh, auth }, trial) => {
      const name = endpoint.split("/").at(-1);
      log.push(`save ${name} ${p256dh} ${auth} trial:${trial}`);
      await state.whileSaving();
      return state.saved;
    },
    clear: async () => {
      log.push("clear");
      await state.whileClearing();
    },
    wanted: {
      getSnapshot: () => state.wanted,
      set: (next) => {
        state.wanted = next;
      },
    },
    now: () => state.now,
  });
  return { toggle, log, state };
}

const granted = async () => "granted" as const;

describe("turning the notifications on", () => {
  test("makes an address with the key of the Mac and asks for a trial", async () => {
    const { toggle, log, state } = setUp();
    const failure = await toggle.turnOn(granted);

    expect([failure, state.wanted, log]).toEqual([
      null,
      true,
      [`subscribe ${KEY_BYTES.join(",")}`, "save new public auth trial:true"],
    ]);
  });

  // 待ってから求めると、iPhone が確認を出さない。
  test("asks the phone at once, within the press", () => {
    let asked = false;
    void setUp().toggle.turnOn(async () => {
      asked = true;
      return "blocked";
    });

    expect(asked).toBe(true);
  });

  test("does nothing more when the phone does not allow it", async () => {
    const { toggle, log, state } = setUp();
    const failure = await toggle.turnOn(async () => "blocked");

    expect([failure, state.wanted, log]).toEqual(["blocked", false, []]);
  });

  test.each(["undelivered", "refused", "unreachable"] as const)(
    "takes everything back when the Mac answers %s",
    async (saved) => {
      const { toggle, log, state } = setUp({ saved });
      const failure = await toggle.turnOn(granted);

      expect([failure, state.wanted, log.slice(-2)]).toEqual([
        saved,
        false,
        ["clear", "unsubscribe new"],
      ]);
    },
  );

  test("tells when the Mac does not give its key", async () => {
    expect(await setUp({ key: null }).toggle.turnOn(granted)).toBe(
      "unreachable",
    );
  });

  test.each([
    ["has no way to receive them", { noEntry: true }],
    ["refuses to receive them", { refuses: true }],
    ["gives an address without keys", { malformed: true }],
  ])("tells when the browser %s", async (_case, options) => {
    expect(await setUp(options).toggle.turnOn(granted)).toBe("failed");
  });
});

describe("turning the notifications off", () => {
  test("tells the Mac and drops the address", async () => {
    const { toggle, log, state } = setUp({ current: KEY_BYTES, wanted: true });
    await toggle.turnOff();

    expect([state.wanted, log]).toEqual([false, ["clear", "unsubscribe old"]]);
  });

  test("drops the address without waiting for a Mac that sleeps", () => {
    const { toggle, log, state } = setUp({ current: KEY_BYTES, wanted: true });
    state.whileClearing = () => new Promise(() => undefined);
    void toggle.turnOff();

    return expect(
      Bun.sleep(1).then(() => log.includes("unsubscribe old")),
    ).resolves.toBe(true);
  });

  test("tells the Mac even when the browser has no address", async () => {
    const { toggle, log } = setUp({ noEntry: true, wanted: true });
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
      wanted: { getSnapshot: () => true, set: () => undefined },
      now: () => 0,
    });

    expect(await toggle.turnOff()).toBeUndefined();
  });
});

describe("while the switch is changing", () => {
  test("shows the wished value, and tells when it starts and ends", async () => {
    const { toggle } = setUp();
    const seen: (boolean | null)[] = [];
    const stop = toggle.subscribe(() => seen.push(toggle.changing()));
    await toggle.turnOn(granted);
    stop();
    await toggle.turnOff();

    expect(seen).toEqual([true, null]);
  });

  test("takes no other press", async () => {
    const { toggle, log, state } = setUp();
    const second: unknown[] = [];
    state.whileSaving = async () => {
      second.push(await toggle.turnOn(granted));
      await toggle.turnOff();
    };
    await toggle.turnOn(granted);

    expect([second, state.wanted, log.length]).toEqual([[null], true, 2]);
  });

  // 許可の確認を出すと、画面が一度隠れて、前に出たことになる。
  test("the address that is being made is not taken for a leftover", async () => {
    const { toggle, log } = setUp({ current: KEY_BYTES });
    await toggle.turnOn(async () => {
      await toggle.check(true);
      return "granted";
    });

    expect(log).toEqual(["save old public auth trial:true"]);
  });
});

describe("opening the app again with the notifications on", () => {
  test("sends the same address without a trial", async () => {
    const { toggle, log } = setUp({ current: KEY_BYTES, wanted: true });
    const lost = await toggle.check(true);

    expect([lost, log]).toEqual([false, ["save old public auth trial:false"]]);
  });

  test("makes a new address when the old one vanished", async () => {
    const { toggle, log } = setUp({ wanted: true });
    await toggle.check(true);

    expect(log).toEqual([
      `subscribe ${KEY_BYTES.join(",")}`,
      "save new public auth trial:false",
    ]);
  });

  test("makes a new address when the key of the Mac changed", async () => {
    const { toggle, log } = setUp({
      current: KEY_BYTES,
      key: OTHER_KEY,
      wanted: true,
    });
    await toggle.check(true);

    expect(log).toEqual([
      "unsubscribe old",
      "subscribe 0,0,0",
      "save new public auth trial:false",
    ]);
  });

  test("keeps the address when the browser does not tell its key", async () => {
    const { toggle, log } = setUp({ current: null, wanted: true });
    await toggle.check(true);

    expect(log).toEqual(["save old public auth trial:false"]);
  });

  test("does not check again within the hour", async () => {
    const { toggle, log, state } = setUp({ current: KEY_BYTES, wanted: true });
    await toggle.check(true);
    state.now += PUSH_CHECK_INTERVAL_MS - 1;
    await toggle.check(true);
    const early = log.length;
    state.now += 1;
    await toggle.check(true);

    expect([early, log.length]).toEqual([1, 2]);
  });

  test("tries again at the next opening when the Mac could not be reached", async () => {
    const { toggle, log, state } = setUp({
      current: KEY_BYTES,
      saved: "unreachable",
      wanted: true,
    });
    const lost = await toggle.check(true);
    await toggle.check(true);

    expect([lost, state.wanted, log.length]).toEqual([false, true, 2]);
  });

  test("does not touch anything while the phone does not allow them", async () => {
    const { toggle, log, state } = setUp({ wanted: true });
    await toggle.check(false);

    expect([state.wanted, log]).toEqual([true, []]);
  });

  test("turns them off and says so when no address can be made", async () => {
    const { toggle, log, state } = setUp({ refuses: true, wanted: true });
    const lost = await toggle.check(true);

    expect([lost, state.wanted, log]).toEqual([true, false, ["clear"]]);
  });
});

describe("opening the app again with the notifications off", () => {
  test("drops an address that was left behind", async () => {
    const { toggle, log } = setUp({ current: KEY_BYTES });
    const lost = await toggle.check(true);

    expect([lost, log]).toEqual([false, ["unsubscribe old", "clear"]]);
  });

  test("does not ask the Mac when nothing was left behind", async () => {
    const { toggle, log } = setUp();
    await toggle.check(true);

    expect(log).toEqual([]);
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
      "iOS 16.4 以降で、ホーム画面に追加したアプリから開くと、有効にできます。",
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
