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

/**
 * 入れられなかった理由。
 *
 * `blocked` は、端末が通知を許可していないこと。`failed` は、ブラウザが受け取りを作れなかったこと。
 */
export type TurnOnFailure =
  Exclude<SaveTargetResult, "ok"> | "blocked" | "failed";

/** 開いたままのアプリで、受け取りを確かめ直すまでの間隔(ミリ秒)。 */
export const PUSH_CHECK_INTERVAL_MS = 60 * 60 * 1000;

type Dependencies = {
  /** 受け取りを作る口を返す。なければ null。 */
  readonly entry: () => Promise<PushEntry | null>;
  readonly fetchKey: () => Promise<string | null>;
  readonly save: (
    target: PushTarget,
    trial: boolean,
  ) => Promise<SaveTargetResult>;
  readonly clear: () => Promise<void>;
  /** 利用者が選んだ入切。このブラウザに残る。 */
  readonly wanted: {
    readonly getSnapshot: () => boolean;
    readonly set: (next: boolean) => void;
  };
  readonly now: () => number;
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
    (letter) => letter.charCodeAt(0),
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
 * このデバイスの、通知の受け取りの入切を作る。モジュールで1つだけ持つ。
 *
 * Mac とのやり取りは、1つずつ順に行う。切った要求が、後から入れた要求を追い越して、入れたものを消さないためである。
 *
 * @param deps ブラウザの口と、Mac とのやり取りと、選んだ入切の置き場。
 * @returns 入切と、確かめ直しの操作。どれも投げない。
 */
export function createPhonePushSwitch({
  entry,
  fetchKey,
  save,
  clear,
  wanted,
  now,
}: Dependencies) {
  // 変えている途中の、変えたい値。変えていなければ null。
  let changing: boolean | null = null;
  let checkedAt: number | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();

  const setChanging = (next: boolean | null) => {
    changing = next;
    for (const listener of listeners) listener();
  };

  // 前のやり取りが終わってから始める。渡す仕事は、投げない。
  function inTurn<Result>(task: () => Promise<Result>): Promise<Result> {
    const result = queue.then(task);
    queue = result;
    return result;
  }

  // 受け取りを用意して、Mac に届ける。
  async function register(
    trial: boolean,
  ): Promise<SaveTargetResult | "failed"> {
    const key = await fetchKey();
    if (key === null) return "unreachable";
    try {
      const manager = await entry();
      if (manager === null) return "failed";
      const subscription = await subscriptionFor(manager, key);
      const { endpoint, keys } = subscriptionJson.parse(subscription.toJSON());
      return await save({ endpoint, ...keys }, trial);
    } catch {
      return "failed";
    }
  }

  // 残っている受け取りを消す。残っていなければ false。
  async function unsubscribe(): Promise<boolean> {
    try {
      const subscription = await (await entry())?.getSubscription();
      return (await subscription?.unsubscribe()) ?? false;
    } catch {
      return false;
    }
  }

  return {
    /** 変えている途中かが変わったことを、知らせる相手を足す。 */
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    changing: () => changing,
    /**
     * 入れる。入れられなければ、途中のものを片付けて、理由を返す。
     *
     * @param ask 端末の許可を求める関数。押した操作の中で、待たずに呼ぶ。待つと、iPhone が確認を出さない。
     * @returns 入れられなかった理由。入ったか、変えている途中なら null。
     */
    async turnOn(
      ask: () => Promise<"granted" | "blocked">,
    ): Promise<TurnOnFailure | null> {
      if (changing !== null) return null;
      setChanging(true);
      try {
        if ((await ask()) === "blocked") return "blocked";
        return await inTurn(async () => {
          const result = await register(true);
          if (result === "ok") {
            wanted.set(true);
            checkedAt = now();
            return null;
          }
          await Promise.all([clear(), unsubscribe()]);
          return result;
        });
      } finally {
        setChanging(null);
      }
    },
    /** 切る。Mac に届かなくても、受け取りを消すので、通知は届かなくなる。 */
    async turnOff(): Promise<void> {
      if (changing !== null) return;
      wanted.set(false);
      setChanging(false);
      await inTurn(() => Promise.all([clear(), unsubscribe()]));
      setChanging(null);
    },
    /**
     * 選んだ入切と、受け取りの実態を合わせる。画面を開いたときと、前に出たときに呼ぶ。
     *
     * 入なら、受け取りが残っているかを確かめ、なくなっていれば作り直して、Mac に届ける。iPhone は、受け取りを知らせずに消すことがある。
     * 切なら、残っている受け取りを消す。切っている途中か、入れている途中で閉じると、残ることがある。
     *
     * @param allowed 端末が通知を許可しているか。
     * @returns 入だったのに、受け取りを作り直せずに切に戻したら true。
     */
    check: (allowed: boolean): Promise<boolean> =>
      inTurn(async () => {
        if (changing !== null) return false;
        if (!wanted.getSnapshot()) {
          if (await unsubscribe()) await clear();
          return false;
        }
        const recent =
          checkedAt !== null && now() - checkedAt < PUSH_CHECK_INTERVAL_MS;
        if (!allowed || recent) return false;
        const result = await register(false);
        if (result === "ok") checkedAt = now();
        // Mac に届かなかっただけなら、次に確かめるときに、やり直す。
        if (result === "ok" || result === "unreachable") return false;
        wanted.set(false);
        await Promise.all([clear(), unsubscribe()]);
        return true;
      }),
  };
}

/** 入れられなかった理由を伝える文。 */
export const TURN_ON_FAILURE_TEXTS = {
  blocked:
    "通知が許可されていません。端末の設定の「通知」で AFK Factory を許可してから、もう一度試してください。",
  undelivered:
    "Apple に通知を渡せませんでした。時間をおいてから、もう一度試してください。",
  refused: "このブラウザの通知には対応していません。",
  failed: "通知の受け取りを作れませんでした。もう一度試してください。",
  unreachable: "Mac に接続できませんでした。もう一度試してください。",
} as const satisfies Record<TurnOnFailure, string>;

/** 開いたときに、受け取りを作り直せず、切に戻したことを伝える文。 */
export const PUSH_LOST_TEXT =
  "このデバイスの通知が無効になりました。設定でもう一度有効にしてください。";

/**
 * このデバイスで、今は通知を入れられない理由の文を決める。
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
      ? "iOS 16.4 以降で、ホーム画面に追加したアプリから開くと、有効にできます。"
      : "このブラウザは通知に対応していません。";
  }
  return device.permission === "denied"
    ? "通知が許可されていません。端末の設定の「通知」で AFK Factory を許可してください。"
    : undefined;
}
