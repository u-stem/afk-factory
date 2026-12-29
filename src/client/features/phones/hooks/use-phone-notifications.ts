import { useEffect, useSyncExternalStore } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  clearPushTarget,
  fetchPushKey,
  savePushTarget,
} from "@/client/features/phones/api/phone-notifications-api";
import {
  createPhonePushSwitch,
  PUSH_LOST_TEXT,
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
  wanted: notificationsPreference,
  now: Date.now,
});

/**
 * デバイスの画面を開くたびに、通知の入切と、受け取りの実態を合わせる。アプリの枠で1回だけ呼ぶ。
 *
 * 決め方は `createPhonePushSwitch` の `check` にある。
 *
 * @param onPhone デバイスの画面か。Mac の画面では、何もしない。
 */
export function useCheckPhoneNotifications(onPhone: boolean): void {
  useEffect(() => {
    if (!onPhone || !notificationsSupported()) return undefined;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const lost = await phonePush.check(Notification.permission === "granted");
      if (lost) notifyError(PUSH_LOST_TEXT);
    };
    void check();
    const onVisible = () => void check();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [onPhone]);
}

/** このデバイスの通知の入切。 */
type PhoneNotificationsSwitch = SwitchState & {
  /** 今は入れられない理由。入れられるなら undefined。 */
  readonly unavailableReason: string | undefined;
};

/**
 * このデバイスの通知の入切を扱う。設定の画面の行が使う。
 *
 * 入れるときは、端末の許可を求め、Mac に送り先を届けて、試しの通知を1つ送ってもらう。
 * どこかで失敗したら、切に戻して、理由をトーストで伝える。
 *
 * @returns 入切。終わるまでは、押した値を見せ、次の押下を受けない。画面を離れて戻っても同じである。
 */
export function usePhoneNotifications(): PhoneNotificationsSwitch {
  const wanted = useNotificationsPreference();
  const permission = useNotificationPermission();
  const changing = useSyncExternalStore(
    phonePush.subscribe,
    phonePush.changing,
  );
  const supported = notificationsSupported();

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
      if (!next) return phonePush.turnOff();
      const failure = await phonePush.turnOn(() =>
        requestNotifications({
          permission: () => Notification.permission,
          request: () => Notification.requestPermission(),
        }),
      );
      if (failure !== null) notifyError(TURN_ON_FAILURE_TEXTS[failure]);
      return undefined;
    },
  };
}
