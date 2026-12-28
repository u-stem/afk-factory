import { z } from "zod";

import type {
  PushTarget,
  SaveTargetResult,
} from "@/client/features/phones/api/phone-notifications-api";

/** ブラウザが持つ、通知の受け取り。`PushSubscription` が満たす。 */
type Subscription = {
  readonly options: { readonly applicationServerKey: ArrayBuffer | null };
  toJSON(): unknown;
  unsubscribe(): Promise<boolean>;
};

/** 通知の受け取りを作る口。`PushManager` が満たす。 */
export type PushEntry = {
  getSubscription(): Promise<Subscription | null>;
  subscribe(options: {
    readonly userVisibleOnly: true;
    readonly applicationServerKey: Uint8Array<ArrayBuffer>;
  }): Promise<Subscription>;
};

/** 入れられなかった理由。`unsupported` は、このブラウザに、通知を受け取る仕組みがないこと。 */
export type TurnOnFailure =
  "undelivered" | "refused" | "unreachable" | "unsupported";

type Dependencies = {
  /** 受け取りを作る口を返す。なければ null。 */
  readonly entry: () => Promise<PushEntry | null>;
  readonly fetchKey: () => Promise<string | null>;
  readonly save: (
    target: PushTarget,
    trial: boolean,
  ) => Promise<SaveTargetResult>;
  readonly clear: () => Promise<void>;
};

const subscriptionJson = z.object({
  endpoint: z.string(),
  keys: z.object({ p256dh: z.string(), auth: z.string() }),
});

const toBase64Url = (buffer: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

const fromBase64Url = (text: string) =>
  Uint8Array.from(
    atob(text.replaceAll("-", "+").replaceAll("_", "/")),
    (letter) => letter.codePointAt(0) ?? 0,
  );

// 今の受け取りが、この Mac の鍵で作ったものか。ブラウザが鍵を教えなければ、同じとみなす。
function isFor(subscription: Subscription, key: string): boolean {
  const made = subscription.options.applicationServerKey;
  return made === null || toBase64Url(made) === key;
}

// 今の受け取りを使う。なければ作る。Mac の鍵が替わっていれば、作り直す。
async function subscriptionFor(
  entry: PushEntry,
  key: string,
): Promise<Subscription> {
  const current = await entry.getSubscription();
  if (current !== null && isFor(current, key)) return current;
  // 別の鍵で作ったものが残っていると、ブラウザが、新しく作るのを断る。
  await current?.unsubscribe();
  return entry.subscribe({
    userVisibleOnly: true,
    applicationServerKey: fromBase64Url(key),
  });
}

/**
 * このスマホの、通知の受け取りの入切を作る。
 *
 * @param deps ブラウザの口と、Mac とのやり取り。
 * @returns `turnOn` は、許可を得た後に呼ぶ。入れられなければ、途中のものを片付けて、理由を返す。入れば null。
 *   `turnOff` は切る。
 *   `renew` は、受け取りが残っているかを確かめ、なくなっていれば作り直して、Mac に届ける。届かなくても、次に開いたときにやり直す。
 */
export function createPhonePushSwitch({
  entry,
  fetchKey,
  save,
  clear,
}: Dependencies) {
  // 受け取りを用意して、Mac に届ける。
  async function register(
    trial: boolean,
  ): Promise<SaveTargetResult | "unsupported"> {
    const key = await fetchKey();
    if (key === null) return "unreachable";
    try {
      const manager = await entry();
      if (manager === null) return "unsupported";
      const subscription = await subscriptionFor(manager, key);
      const { endpoint, keys } = subscriptionJson.parse(subscription.toJSON());
      return await save({ endpoint, ...keys }, trial);
    } catch {
      return "unsupported";
    }
  }

  async function turnOff(): Promise<void> {
    await clear();
    try {
      const subscription = await (await entry())?.getSubscription();
      await subscription?.unsubscribe();
    } catch {
      // 受け取りが残っても、Mac は、もう送らない。
    }
  }

  return {
    async turnOn(): Promise<TurnOnFailure | null> {
      const result = await register(true);
      if (result === "ok") return null;
      await turnOff();
      return result;
    },
    turnOff,
    async renew(): Promise<void> {
      await register(false);
    },
  };
}

/** 入れられなかった理由を伝える文。`blocked` は、端末が通知を許可していないこと。 */
export const TURN_ON_FAILURE_TEXTS = {
  blocked:
    "通知が許可されていません。端末の設定の「通知」で AFK Factory を許可してから、もう一度お試しください。",
  undelivered:
    "Apple に通知を渡せませんでした。時間をおいてから、もう一度お試しください。",
  refused: "このブラウザの通知には対応していません。",
  unsupported: "このブラウザの通知には対応していません。",
  unreachable: "Mac につながりませんでした。もう一度お試しください。",
} as const satisfies Record<TurnOnFailure | "blocked", string>;

/**
 * このスマホで、今は通知を入れられない理由の文を決める。
 *
 * iPhone と iPad は、ホーム画面に足したアプリだけに、通知の仕組みを渡す。
 *
 * @param device `supported` は、ブラウザに通知の仕組みがあるか。`apple` は iPhone か iPad か。
 *   `permission` は、端末の許可。
 * @returns 入れられるなら undefined。
 */
export function pushUnavailableReason(device: {
  readonly supported: boolean;
  readonly apple: boolean;
  readonly permission: NotificationPermission;
}): string | undefined {
  if (!device.supported) {
    return device.apple
      ? "ホーム画面に足したアプリから開くと、入れられます。"
      : "このブラウザは通知に対応していません。";
  }
  return device.permission === "denied"
    ? "通知が許可されていません。端末の設定の「通知」で AFK Factory を許可してください。"
    : undefined;
}
