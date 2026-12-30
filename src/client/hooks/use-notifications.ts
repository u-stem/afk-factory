import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useSyncExternalStore } from "react";

import { notifyError } from "@/client/components/toaster";
import { useAccent } from "@/client/hooks/use-accent";
import { useOnLoaded } from "@/client/hooks/use-on-loaded";
import { inAccent } from "@/client/lib/accent-icons";
import {
  ACTIVITY_EVENTS,
  ACTIVITY_WINDOW_MS,
  createActivityTracker,
  isLookingAtPage,
} from "@/client/lib/notification-activity";
import { createBaseline } from "@/client/lib/notification-baseline";
import { parseNavigateMessage } from "@/client/lib/notification-message";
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
import {
  closeAllNotifications,
  createSerialRunner,
  notifyEnabled,
  syncNotifications,
} from "@/client/lib/notification-sync";
import { createWorkerRegistry } from "@/client/lib/notification-worker";
import type { SwitchState } from "@/client/lib/switch-state";
import { APP_NAME } from "@/shared/app-name";
import type { AttentionEntry } from "@/shared/attention-text";

/** 通知の入切。設定の画面のスイッチとコマンドパレットが、同じ形で受け取る。 */
export type NotificationsSwitch = SwitchState & {
  /** ブラウザが、このサイトの通知を拒否しているか。拒否していると、ページからは入れられない。 */
  readonly blocked: boolean;
};

const SERVICE_WORKER_URL = "/sw.js";
// サービスワーカーが動き出すのを待つ長さ。インストールが終わらないと、待ちは終わらないため。
const WORKER_READY_TIMEOUT_MS = 10 * 1000;
const NOTIFICATIONS_LOCK_NAME = `${APP_NAME}-notifications`;
const ICON_PATH = "/icon-192.png";
const BLOCKED_MESSAGE =
  "Chrome のサイトの設定でこのサイトの通知を許可してから、もう一度試してください。";

/** 通知の入切。設定の画面のスイッチとコマンドパレットと、通知を出す側が同じ値を見るよう、モジュールで1つだけ持つ。デバイスの入切も、同じものを使う。 */
export const notificationsPreference = createNotificationsStore();

// 入れた時点の人の出番を、知らせ済みにする。ファクトリーの状態を読めていないうちに入れたときは、最初に読めた一覧を知らせ済みにする。
const baseline = createBaseline();

// サービスワーカーを、読み込みが終わってから登録し、動き出すのを待つ。失敗は拒否で返す。
function startWorker(): Promise<ServiceWorkerRegistration> {
  const loaded =
    document.readyState === "complete"
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          window.addEventListener("load", () => resolve(), { once: true });
        });
  return loaded
    .then(() => navigator.serviceWorker.register(SERVICE_WORKER_URL))
    .then(() => navigator.serviceWorker.ready);
}

function timeoutAfter(ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timed out")), ms);
  });
  return { promise, cancel: () => clearTimeout(timer) };
}

/** サービスワーカーの登録。失敗しても覚えない。次の読み直しで、もう一度用意する。失敗は、コンソールにも未処理の拒否にもしない。通知が出ないだけで、画面は使えるため。 */
export const notificationWorker = createWorkerRegistry({
  start: startWorker,
  timeout: timeoutAfter,
  timeoutMs: WORKER_READY_TIMEOUT_MS,
});

// 人の入力の時刻を覚える。前に置いたまま席を離れたタブを、見ているとみなさないため。
const activity = createActivityTracker({
  now: () => Date.now(),
  windowMs: ACTIVITY_WINDOW_MS,
});

// 読み直しの仕事を、重ねずに1つずつ動かす。
const runSerially = createSerialRunner();

// 同じオリジンのタブが、同時に印を読み書きしないための枠(Web Locks)。ほかのタブが動いていれば、そのタブに任せる。
// 枠の API がないブラウザでは、枠なしで動かす。
function withLock(task: () => Promise<void>): Promise<void> {
  if (!("locks" in navigator)) return task();
  return navigator.locks.request(
    NOTIFICATIONS_LOCK_NAME,
    { ifAvailable: true },
    (lock) => (lock === null ? undefined : task()),
  );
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
  const stop = notificationsPreference.subscribe(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === NOTIFICATIONS_STORAGE_KEY)
      notificationsPreference.reload();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    stop();
    window.removeEventListener("storage", onStorage);
  };
}

function looking(away: boolean): boolean {
  return isLookingAtPage({
    visible: document.visibilityState === "visible",
    focused: document.hasFocus(),
    active: activity.isActive(),
    away,
  });
}

/**
 * このブラウザでの、通知の入切。ほかのタブが変えたときも、描き直す。
 *
 * @returns 利用者が選んだ入切。許可が外れているかは、含まない。
 */
export function useNotificationsPreference(): boolean {
  return useSyncExternalStore(
    subscribePreference,
    notificationsPreference.getSnapshot,
  );
}

/**
 * 通知の、ブラウザの許可。ブラウザの設定で変えたときも、描き直す。
 *
 * @returns 今の許可。通知の API がなければ `denied`。
 */
export function useNotificationPermission(): NotificationPermission {
  return useSyncExternalStore(subscribePermission, readPermission);
}

/**
 * 通知を扱う。アプリの枠で1回だけ呼び、設定の画面のスイッチとコマンドパレットの両方へ渡す。
 *
 * 通知は、ブラウザの通知(`registration.showNotification`)で出す。タブを閉じた後でも、押せば開くため。
 * 入切は、このブラウザだけのもの(`localStorage`)。ブラウザごとに、通知の許可が別にあるため。
 * 通知を出すのは、入っていて、ブラウザが許可しているときだけ。許可を外されたら、入のままでも切の見た目にする。
 * サービスワーカーは、通知の API があるブラウザでは、読み込みの後に登録する。通知を押すと、そこから画面を移す知らせが届き、ルーターで移る。
 * 人の出番が増えたら、1つにつき1回だけ出し(`planNotifications`)、解けたものは閉じる。出せなかったものは、次の読み直しでもう一度出す(`syncNotifications`)。
 * 人がページを見ているとき(見えていて、フォーカスがあり、60秒以内に入力があったとき)は、通知を出さずに知らせ済みにする。
 * 離席中は、ページが見えていても、見ていないとみなす。離席を始めたときに、入力の記録も捨てる。始めた直後の出番も、通知するため。
 * 読み直しは重ねず、同じオリジンのタブどうしも、Web Locks で同時に動かさない。
 * 切ったとき(許可が外れたときも)は、出ている通知をすべて閉じる。
 * 入にしたときに、今ある人の出番は、知らせ済みにする。一度に通知が並ばないため。
 * ファクトリーの状態を読めていないうちに入れたときは、最初に読めた一覧を、知らせ済みにする(`createBaseline`)。
 * 入にした直後に、試しの通知(「通知を有効にしました」)を1つ出す。ページを見ていても出す。macOS 側で止められていると、ページからは分からないため。
 * 許可の確認は、押した操作の中で、同期で呼ぶ。設定の画面のスイッチも、⌘K の選択も、確認を出す前に待たない(ユーザー操作として数えられるため)。
 *
 * @param attention ルートの loader が読んだ、人の出番。ファクトリーを読めていなければ undefined で、通知は出し入れしない。
 * @param state `away` は離席中か。ファクトリーの状態の `away` が持つかで決める。
 *   `onPhone` はデバイスの画面か。デバイスには、Mac のサーバーが送るので、画面からは出さず、解けたものを閉じるだけにする。
 * @returns 入切。通知の API がないブラウザでは undefined(コマンドは出さず、設定の画面のスイッチは、使えないことを伝える)。
 */
export function useNotifications(
  attention: readonly AttentionEntry[] | undefined,
  { away, onPhone }: { readonly away: boolean; readonly onPhone: boolean },
): NotificationsSwitch | undefined {
  const { accent } = useAccent();
  const router = useRouter();
  const supported = notificationsSupported();
  const wanted = useNotificationsPreference();
  const permission = useNotificationPermission();
  const effective = notificationsEffective({
    preference: wanted,
    supported,
    permission,
  });

  useEffect(() => {
    if (!supported) return;
    void notificationWorker.get();
    const onMessage = (event: MessageEvent) => {
      const path = parseNavigateMessage(event.data, location.origin);
      if (path !== null) router.history.push(path);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    const record = () => activity.record();
    for (const type of ACTIVITY_EVENTS) {
      window.addEventListener(type, record, { capture: true, passive: true });
    }
    return () => {
      navigator.serviceWorker.removeEventListener("message", onMessage);
      for (const type of ACTIVITY_EVENTS) {
        window.removeEventListener(type, record, { capture: true });
      }
    };
  }, [supported, router]);

  // 離席を始めたら、入力の記録を捨てる。幕を出した押下が、見ている証拠に残らないようにする。
  useEffect(() => {
    if (away) activity.forget();
  }, [away]);

  // 通知が出る状態なら、人の出番に合わせて出し入れする。切れたとき(切った、許可が外れた)は、出ている通知をすべて閉じる。
  const sync = () => {
    if (!supported) return;
    if (!effective) {
      void runSerially(() => closeAllNotifications(notificationWorker.get));
      return;
    }
    if (attention === undefined) return;
    // 状態を読めない間に入れたときの、最初の一覧。通知の出し入れの前に、知らせ済みにする。
    const handled = baseline.take(attention);
    if (handled !== undefined) saveHandledKeys(handled);
    void runSerially(() =>
      syncNotifications(
        {
          worker: notificationWorker.get,
          lock: withLock,
          readHandled: readHandledKeys,
          saveHandled: saveHandledKeys,
          looking: () => onPhone || looking(away),
          iconUrl: inAccent(ICON_PATH, accent),
        },
        attention,
      ),
    );
  };
  const syncNow = useEffectEvent(sync);
  useEffect(() => syncNow(), [supported, effective, attention, away]);
  // 出せなかったものと、閉じられなかったものを、読み直すたびにやり直す。人の出番が変わらない間は、上のエフェクトは動かない。
  useOnLoaded(sync);

  if (!supported) return undefined;

  const setChecked = async (next: boolean) => {
    if (!next) {
      baseline.cancel();
      notificationsPreference.set(false);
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
    // 今ある人の出番は、入にした時点で知らせ済みにする。読めていなければ、最初に読めた一覧を、知らせ済みにする。
    const handled = baseline.arm(attention);
    if (handled !== undefined) saveHandledKeys(handled);
    notificationsPreference.set(true);
    // 入れた直後に、試しの通知を1つ出す。macOS 側で止められていると、ページからは分からないため。
    // 出し入れの仕事(`runSerially`)には載せない。仕事は、動いている間に来た分を最新の1つに置き換えるので、試しの通知が落ちるため。
    // 試しの通知は、人の出番の出し入れが閉じる相手に入らない(`ENABLED_TAG`)。
    void notifyEnabled({
      worker: notificationWorker.get,
      iconUrl: inAccent(ICON_PATH, accent),
      path: `${location.pathname}${location.search}${location.hash}`,
    });
  };
  return { checked: effective, blocked: permission === "denied", setChecked };
}
