import type { Clock } from "@/server/application/ports/clock";
import type {
  PhonePushMessage,
  PhonePushSender,
  PhonePushTarget,
} from "@/server/application/ports/phone-push-sender";
import type {
  PhonePushStore,
  PhonePushSubscription,
} from "@/server/application/ports/phone-push-store";
import {
  PHONE_PUSH_RETRY_MS,
  PHONE_PUSH_SETTLE_MS,
  planPhonePush,
} from "@/server/domain/phone-push";

/** デバイスに知らせる1件。`tag` は人の出番の `key` で、`url` は画面の中のパスである。 */
type PhoneNotice = PhonePushMessage;

/** デバイスへの通知。 */
export type PhonePush = {
  /** デバイスが通知を入れるときに使う、この Mac の公開鍵。 */
  publicKey(): string;
  /**
   * 1台のデバイスの通知を入れる。入れてあれば、送り先だけを替える。
   *
   * 初めて入れたときは、今ある人の出番を知らせ済みにする。入れたとたんに、前からある分が並ばないようにするためである。
   *
   * @param options `trial` が真なら、届くかを利用者に見てもらう通知を、すぐに1つ送る。
   * @returns 頼まれた試しの通知を、Apple が受け取らなければ false。
   */
  subscribe(
    phoneId: string,
    target: PhonePushTarget,
    options: { readonly trial: boolean },
  ): Promise<boolean>;
  /** 1台のデバイスの通知を切る。 */
  unsubscribe(phoneId: string): void;
  /** 新しい人の出番を、通知を入れたデバイスに送る。見張りが、間を空けて呼ぶ。 */
  deliver(): Promise<void>;
};

type Dependencies = {
  readonly clock: Clock;
  readonly subscriptions: PhonePushStore;
  readonly sender: PhonePushSender;
  /** 今の人の出番を、通知の文にしたもの。 */
  readonly notices: () => Promise<readonly PhoneNotice[]>;
  /** 通知を入れた直後の、試しの通知。 */
  readonly enabledNotice: PhoneNotice;
  /** デバイスの入口の、`https://` から始まる名前。登録を始めたことがなければ null。 */
  readonly origin: () => string | null;
  /** Mac の画面を、人が見ているか。 */
  readonly watched: () => boolean;
  readonly log: (message: string) => void;
};

/**
 * デバイスへの通知を作る。
 *
 * 知らせるのは、Mac の画面の通知と同じ人の出番で、1台につき1回である。
 * Mac の画面を見ている間に起きたことは、送らずに知らせ済みにする。
 *
 * @param deps 保存先、送る口、人の出番、入口の名前、見ているか。
 * @returns 通知の入切と、送る操作。
 */
export function createPhonePush({
  clock,
  subscriptions,
  sender,
  notices,
  enabledNotice,
  origin,
  watched,
  log,
}: Dependencies): PhonePush {
  const startedAt = clock.now().getTime();
  // 失敗したデバイスごとの、次に送ってよい時刻と、最後に書いた理由。起こし直すと忘れ、すぐに試す。
  const failures = new Map<string, { until: number; reason: string }>();

  // 送れたら true。送り先が使えなければ、その送り先を消す。
  async function sendTo(
    { phoneId, ...target }: PhonePushTarget & { readonly phoneId: string },
    { url, ...notice }: PhoneNotice,
    base: string,
  ): Promise<boolean> {
    const result = await sender.send(target, {
      ...notice,
      url: `${base}${url}`,
    });
    if (result.kind === "failed") {
      if (failures.get(phoneId)?.reason !== result.reason) {
        log(`Failed to send a notification to a phone (${result.reason}).`);
      }
      failures.set(phoneId, {
        until: clock.now().getTime() + PHONE_PUSH_RETRY_MS,
        reason: result.reason,
      });
      return false;
    }
    failures.delete(phoneId);
    if (result.kind === "gone") {
      subscriptions.remove(phoneId, target.endpoint);
      return false;
    }
    return true;
  }

  async function deliverTo(
    { told: before, ...subscription }: PhonePushSubscription,
    current: readonly PhoneNotice[],
    base: string,
  ): Promise<void> {
    const { phoneId, endpoint } = subscription;
    const { fresh, told } = planPhonePush(
      current.map(({ tag }) => tag),
      before,
    );
    const now = clock.now().getTime();
    // 起こした直後は、消えたように見えても、印を残す(`PHONE_PUSH_SETTLE_MS`)。
    const kept = now - startedAt < PHONE_PUSH_SETTLE_MS ? before : told;
    if (watched()) {
      if (fresh.length > 0 || kept.length < before.length) {
        subscriptions.setTold(phoneId, endpoint, [...kept, ...fresh]);
      }
      return;
    }
    if (now < (failures.get(phoneId)?.until ?? 0)) return;
    if (kept.length < before.length) {
      subscriptions.setTold(phoneId, endpoint, kept);
    }
    const done = [...kept];
    for (const notice of current.filter(({ tag }) => fresh.includes(tag))) {
      // 送っている間に、通知を切ったか、登録を外したか、送り先を替えたかもしれない。
      if (subscriptions.find(phoneId)?.endpoint !== endpoint) return;
      if (!(await sendTo(subscription, notice, base))) return;
      // 1つ送るたびに書く。途中でサーバーが止まっても、送った分を繰り返さない。
      done.push(notice.tag);
      subscriptions.setTold(phoneId, endpoint, done);
    }
  }

  return {
    publicKey: () => sender.publicKey(),
    async subscribe(phoneId, { endpoint, p256dh, auth }, { trial }) {
      const told =
        subscriptions.find(phoneId)?.told ??
        (await notices()).map(({ tag }) => tag);
      const subscription = { phoneId, endpoint, p256dh, auth };
      subscriptions.save({ ...subscription, told });
      if (!trial) return true;
      const base = origin();
      return base !== null && sendTo(subscription, enabledNotice, base);
    },
    unsubscribe: (phoneId) => subscriptions.remove(phoneId),
    async deliver() {
      const base = origin();
      const listening = subscriptions.list();
      if (base === null || listening.length === 0) return;
      const current = await notices();
      for (const { phoneId, endpoint } of listening) {
        // 出番を読んでいる間に、入れたか送り先を替えたデバイスは、次の回に回す。読んだ出番のほうが、知らせ済みの印より古いためである。
        const subscription = subscriptions.find(phoneId);
        if (subscription?.endpoint === endpoint) {
          await deliverTo(subscription, current, base);
        }
      }
    },
  };
}
