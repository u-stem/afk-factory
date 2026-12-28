import { useEffect, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  clearPushTarget,
  fetchPushKey,
  savePushTarget,
} from "@/client/features/phones/api/phone-notifications-api";
import {
  createPhonePushSwitch,
  type PushEntry,
  pushUnavailableReason,
  TURN_ON_FAILURE_TEXTS,
} from "@/client/features/phones/lib/phone-push";
import {
  notificationsPreference,
  notificationWorker,
  useNotificationPermission,
  useNotificationsPreference,
} from "@/client/hooks/use-notifications";
import {
  notificationsEffective,
  notificationsSupported,
  requestNotifications,
} from "@/client/lib/notification-support";
import { deviceNameOf } from "@/client/lib/phone-entry";
import type { SwitchState } from "@/client/lib/switch-state";

declare global {
  interface Window {
    /** iOS 18.4 から。サービスワーカーがなくても、通知を受け取れる。 */
    readonly pushManager?: PushManager;
  }
}

// 開いたままのアプリが前に出たときに、受け取りを確かめ直すまでの間隔(ミリ秒)。
const RENEW_INTERVAL_MS = 60 * 60 * 1000;

async function pushEntry(): Promise<PushEntry | null> {
  if (window.pushManager !== undefined) return window.pushManager;
  const registration = await notificationWorker.get();
  return registration?.pushManager ?? null;
}

const phonePush = createPhonePushSwitch({
  entry: pushEntry,
  fetchKey: fetchPushKey,
  save: savePushTarget,
  clear: clearPushTarget,
});

function isOn(): boolean {
  return notificationsEffective({
    preference: notificationsPreference.getSnapshot(),
    supported: notificationsSupported(),
    permission: notificationsSupported() ? Notification.permission : "denied",
  });
}

/**
 * スマホの画面を開くたびに、通知の受け取りが残っているかを確かめ、なくなっていれば作り直す。アプリの枠で1回だけ呼ぶ。
 *
 * iPhone は、受け取りを知らせずに消すことがある。消えたことは、開いたときにしか分からない。
 *
 * @param onPhone スマホの画面か。Mac の画面では、何もしない。
 */
export function useRenewPhoneNotifications(onPhone: boolean): void {
  useEffect(() => {
    if (!onPhone) return undefined;
    let last = Number.NEGATIVE_INFINITY;
    const renew = () => {
      if (document.visibilityState !== "visible" || !isOn()) return;
      if (Date.now() - last < RENEW_INTERVAL_MS) return;
      last = Date.now();
      void phonePush.renew();
    };
    renew();
    document.addEventListener("visibilitychange", renew);
    return () => document.removeEventListener("visibilitychange", renew);
  }, [onPhone]);
}

/** このスマホの通知の入切。 */
type PhoneNotificationsSwitch = SwitchState & {
  /** 今は入れられない理由。入れられるなら undefined。 */
  readonly unavailableReason: string | undefined;
};

/**
 * このスマホの通知の入切を扱う。設定の画面の行が使う。
 *
 * 入れるときは、端末の許可を求め、Mac に送り先を届けて、試しの通知を1つ送ってもらう。
 * 許可の確認は、押した操作の中で、待たずに呼ぶ。待つと、iPhone が確認を出さない。
 * どこかで失敗したら、切に戻して、理由をトーストで伝える。
 *
 * @returns 入切。終わるまでは、押した値を見せ、次の押下を受けない。
 */
export function usePhoneNotifications(): PhoneNotificationsSwitch {
  const wanted = useNotificationsPreference();
  const permission = useNotificationPermission();
  const [changing, setChanging] = useState<boolean | null>(null);
  const supported = notificationsSupported();

  async function turnOn(): Promise<void> {
    const allowed = await requestNotifications({
      permission: () => Notification.permission,
      request: () => Notification.requestPermission(),
    });
    const failure = allowed === "granted" ? await phonePush.turnOn() : allowed;
    if (failure === null) notificationsPreference.set(true);
    else notifyError(TURN_ON_FAILURE_TEXTS[failure]);
  }

  return {
    checked:
      changing ??
      notificationsEffective({ preference: wanted, supported, permission }),
    unavailableReason: pushUnavailableReason({
      supported,
      apple: deviceNameOf(navigator).startsWith("iP"),
      permission,
    }),
    setChecked: async (next) => {
      if (changing !== null) return;
      setChanging(next);
      if (next) {
        await turnOn();
      } else {
        notificationsPreference.set(false);
        await phonePush.turnOff();
      }
      setChanging(null);
    },
  };
}
