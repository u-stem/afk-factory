import { useRouter } from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  type AttentionEntry,
  notificationContent,
} from "@/client/lib/notification-content";
import { parseNavigateMessage } from "@/client/lib/notification-message";
import { planNotifications } from "@/client/lib/notification-plan";
import {
  createNotificationsStore,
  NOTIFICATIONS_STORAGE_KEY,
  readHandledKeys,
  saveHandledKeys,
} from "@/client/lib/notification-storage";
import {
  notificationsEffective,
  notificationsSupported,
  requestNotifications,
} from "@/client/lib/notification-support";

/** 通知の入切の見た目と、変える関数。サイドバーの行とコマンドパレットが、同じ形で受け取る。 */
export type NotificationsSwitch = {
  /** 通知を、実際に出す状態か。入っていても、ブラウザの許可がなければ false。 */
  readonly checked: boolean;
  /** 入切を変える。入にするときは、許可の確認を出し、許可されなければ入にせず、エラーのトーストで知らせる。 */
  readonly setChecked: (next: boolean) => Promise<void>;
};

const SERVICE_WORKER_URL = "/sw.js";
const ICON_URL = "/icon-192.png";
const BLOCKED_MESSAGE =
  "Chrome のサイトの設定で、このサイトの通知を許可してから、もう一度お試しください。";

// 入切は、サイドバーの行とコマンドパレットと、通知を出す側が同じ値を見るよう、モジュールで1つだけ持つ。
const preference = createNotificationsStore();

let registration: Promise<ServiceWorkerRegistration | null> | undefined;

function whenLoaded(): Promise<void> {
  if (document.readyState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    window.addEventListener("load", () => resolve(), { once: true });
  });
}

// サービスワーカーを、読み込みが終わってから1回だけ登録し、動き出すのを待つ。
// 登録に失敗したら null。失敗は、コンソールにも未処理の拒否にもしない。通知が出ないだけで、画面は使えるため。
function serviceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  registration ??= whenLoaded()
    .then(() => navigator.serviceWorker.register(SERVICE_WORKER_URL))
    .then(() => navigator.serviceWorker.ready)
    .catch(() => null);
  return registration;
}

function readPermission(): NotificationPermission {
  return notificationsSupported() ? Notification.permission : "denied";
}

// ブラウザの設定で許可を変えたとき(外されたとき)に、見た目を合わせる。
function subscribePermission(listener: () => void): () => void {
  let status: PermissionStatus | undefined;
  let closed = false;
  navigator.permissions
    ?.query({ name: "notifications" })
    .then((result) => {
      if (closed) return;
      status = result;
      result.addEventListener("change", listener);
    })
    .catch(() => undefined);
  return () => {
    closed = true;
    status?.removeEventListener("change", listener);
  };
}

// 入切の変化を知らせる。ほかのタブが変えたときも、保存した値を読み直して合わせる。
// `useSyncExternalStore` が、描画のたびに購読し直さないよう、関数は1つだけ作る。
function subscribePreference(listener: () => void): () => void {
  const stop = preference.subscribe(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === NOTIFICATIONS_STORAGE_KEY) preference.reload();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    stop();
    window.removeEventListener("storage", onStorage);
  };
}

// 見ている人に通知は要らない。ページが見えていて、フォーカスがあるときだけ、見ているとみなす。
function isLookingAtPage(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

// 人の出番に合わせて、通知を出し、解けたものを閉じる。失敗は握りつぶす(次の読み直しでやり直す)。
async function syncNotifications(
  entries: readonly AttentionEntry[],
): Promise<void> {
  const worker = await serviceWorkerRegistration();
  if (worker === null) return;
  const shown = await worker.getNotifications();
  // 印を読んでから書くまでの間に、待たない。同じタブの2回の読み直しが重なっても、二重に出さないため。
  const plan = planNotifications({
    entries,
    handled: readHandledKeys(),
    shown: shown.map((notification) => notification.tag),
    attentive: isLookingAtPage(),
  });
  saveHandledKeys(plan.handled);
  for (const entry of plan.show) {
    const content = notificationContent(entry);
    await worker.showNotification(content.title, {
      body: content.body,
      tag: content.tag,
      icon: ICON_URL,
      lang: "ja",
      data: { url: content.url },
    });
  }
  for (const notification of shown) {
    if (plan.close.includes(notification.tag)) notification.close();
  }
}

/**
 * 通知を扱う。アプリの枠で1回だけ呼び、サイドバーの行とコマンドパレットの両方へ渡す。
 *
 * 通知は、ブラウザの通知(`registration.showNotification`)で出す。タブを閉じた後でも、押せば開くため。
 * 入切は、このブラウザだけのもの(`localStorage`)。ブラウザごとに、通知の許可が別にあるため。
 * 通知を出すのは、入っていて、ブラウザが許可しているときだけ。許可を外されたら、入のままでも切の見た目にする。
 * サービスワーカーは、通知の API があるブラウザでは、読み込みの後に登録する。通知を押すと、そこから画面を移す知らせが届き、ルーターで移る。
 * 人の出番が増えたら、1つにつき1回だけ出し(`planNotifications`)、解けたものは閉じる。
 * 入にしたときに、今ある人の出番は、知らせ済みにする。一度に通知が並ばないため。
 *
 * @param attention ルートの loader が読んだ、人の出番。ファクトリーを読めていなければ undefined で、通知は出し入れしない。
 * @returns 入切。通知の API がないブラウザでは undefined(行もコマンドも出さない)。
 */
export function useNotifications(
  attention: readonly AttentionEntry[] | undefined,
): NotificationsSwitch | undefined {
  const router = useRouter();
  const supported = notificationsSupported();
  const wanted = useSyncExternalStore(
    subscribePreference,
    preference.getSnapshot,
  );
  const permission = useSyncExternalStore(subscribePermission, readPermission);
  const effective = notificationsEffective({
    preference: wanted,
    supported,
    permission,
  });

  useEffect(() => {
    if (!supported) return;
    void serviceWorkerRegistration();
    const onMessage = (event: MessageEvent) => {
      const path = parseNavigateMessage(event.data, location.origin);
      if (path !== null) router.history.push(path);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () =>
      navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [supported, router]);

  useEffect(() => {
    if (!effective || attention === undefined) return;
    syncNotifications(attention).catch(() => undefined);
  }, [effective, attention]);

  if (!supported) return undefined;

  const setChecked = async (next: boolean) => {
    if (!next) {
      preference.set(false);
      return;
    }
    const result = await requestNotifications({
      permission: readPermission,
      request: () => Notification.requestPermission(),
    });
    if (result === "blocked") {
      notifyError(BLOCKED_MESSAGE);
      return;
    }
    // 今ある人の出番は、入にした時点で知らせ済みにする。
    saveHandledKeys((attention ?? []).map((entry) => entry.key));
    preference.set(true);
  };
  return { checked: effective, setChecked };
}
