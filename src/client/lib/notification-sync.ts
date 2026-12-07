import {
  ENABLED_TAG,
  enabledNotificationContent,
  notificationContent,
} from "@/client/lib/notification-content";
import { planNotifications } from "@/client/lib/notification-plan";
import type { AttentionEntry } from "@/shared/attention-text";

/** 通知を出すサービスワーカーの登録のうち、使うもの。`ServiceWorkerRegistration` が満たす。 */
export type NotificationWorker = {
  getNotifications(): Promise<
    readonly { readonly tag: string; close(): void }[]
  >;
  showNotification(
    title: string,
    options: {
      readonly body: string;
      readonly tag: string;
      readonly icon: string;
      readonly lang: string;
      readonly data: { readonly url: string };
    },
  ): Promise<void>;
};

type SyncDeps = {
  /** 登録を返す。用意できなければ null(`createWorkerRegistry`)。 */
  readonly worker: () => Promise<NotificationWorker | null>;
  /** 同じオリジンのほかのタブと、同時に動かないための枠。ほかのタブが動いていれば、仕事をせずに返す。 */
  readonly lock: (task: () => Promise<void>) => Promise<void>;
  readonly readHandled: () => readonly string[];
  readonly saveHandled: (keys: readonly string[]) => void;
  /** 人が今このページを見ているか(`isLookingAtPage`)。 */
  readonly looking: () => boolean;
  /** 通知のアイコンの URL。 */
  readonly iconUrl: string;
};

/**
 * 人の出番に合わせて、通知を出し、解けたものを閉じる。
 *
 * 出し入れの決め方は `planNotifications` にある。ここは、決めた通りに動かし、知らせ済みの印を保存する。
 * 知らせ済みにするのは、通知を出せたものと、見ている人に出さないと決めたものだけである。
 * 出すのに失敗したものは、知らせ済みにしない。次の読み直しで、もう一度出す。
 * 印の読み書きと通知の出し入れは、枠(`lock`)の中で行う。複数のタブが、同じ印を同時に読み書きして、二重に出さないため。
 * 失敗は、呼ぶ側に投げる。
 *
 * @param deps 登録、枠、印の読み書き、見ているか、アイコン。
 * @param entries 今の人の出番。
 */
export async function syncNotifications(
  deps: SyncDeps,
  entries: readonly AttentionEntry[],
): Promise<void> {
  const worker = await deps.worker();
  if (worker === null) return;
  await deps.lock(async () => {
    // 通知を入れたことの確かめの通知は、人の出番ではないので、閉じる相手に入れない。
    const shown = (await worker.getNotifications()).filter(
      (notification) => notification.tag !== ENABLED_TAG,
    );
    const plan = planNotifications({
      entries,
      handled: deps.readHandled(),
      shown: shown.map((notification) => notification.tag),
      looking: deps.looking(),
    });
    const failed = new Set<string>();
    for (const entry of plan.show) {
      const content = notificationContent(entry);
      try {
        await worker.showNotification(content.title, {
          body: content.body,
          tag: content.tag,
          icon: deps.iconUrl,
          lang: "ja",
          data: { url: content.url },
        });
      } catch {
        failed.add(entry.key);
      }
    }
    deps.saveHandled(plan.handled.filter((key) => !failed.has(key)));
    for (const notification of shown) {
      if (plan.close.includes(notification.tag)) notification.close();
    }
  });
}

/**
 * 通知を入れた直後に、確かめの通知を1つ出す。
 *
 * macOS の設定で Chrome の通知が止められていても、`Notification.permission` は許可のままで、ページからは分からない。
 * 届くかを、利用者に見てもらうために出す。人がページを見ていても出す(見てもらうのが目的のため)。
 * 出せなくても、入れたことは成り立つので、失敗は握りつぶし、知らせない。知らせ済みの印は触らない。
 *
 * @param deps `worker` は登録を返す関数。`iconUrl` はアイコン。`path` は、今開いているパス。
 */
export async function notifyEnabled(deps: {
  readonly worker: () => Promise<NotificationWorker | null>;
  readonly iconUrl: string;
  readonly path: string;
}): Promise<void> {
  const worker = await deps.worker();
  if (worker === null) return;
  const content = enabledNotificationContent(deps.path);
  try {
    await worker.showNotification(content.title, {
      body: content.body,
      tag: content.tag,
      icon: deps.iconUrl,
      lang: "ja",
      data: { url: content.url },
    });
  } catch {
    // 確かめの通知が出なくても、入れたことは変わらない。
  }
}

/**
 * このオリジンの登録が出している通知を、すべて閉じる。
 *
 * 通知を切ったときと、ブラウザの許可が外れたときに使う。切った後に、前の通知を残さないため。
 *
 * @param worker 登録を返す関数。用意できなければ何もしない。
 */
export async function closeAllNotifications(
  worker: () => Promise<NotificationWorker | null>,
): Promise<void> {
  const registration = await worker();
  if (registration === null) return;
  for (const notification of await registration.getNotifications()) {
    notification.close();
  }
}

/**
 * 仕事を1つずつ動かす。動いている間に来た仕事は、最新の1つだけを待たせ、終わったら動かす。
 *
 * 5秒ごとの読み直しが、前の仕事の終わりを待たずに重ならないようにするため。古い仕事は、新しい状態で動く仕事に置き換わる。
 * 仕事の失敗は握りつぶし、次の仕事は動かす。
 *
 * @returns 仕事を渡す関数。動いている仕事があれば、待たせて、すぐ返る。動かした場合は、待たせた仕事も終わってから返る。
 */
export function createSerialRunner(): (
  task: () => Promise<void>,
) => Promise<void> {
  let running = false;
  let waiting: (() => Promise<void>) | undefined;

  return async function run(task) {
    if (running) {
      waiting = task;
      return;
    }
    running = true;
    try {
      await task();
    } catch {
      // 失敗は、次の読み直しでやり直す。
    } finally {
      running = false;
    }
    const next = waiting;
    waiting = undefined;
    if (next !== undefined) await run(next);
  };
}
