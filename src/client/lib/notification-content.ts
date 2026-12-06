import { CI_PAUSE_TEXTS, FAILURE_TEXTS } from "@/client/lib/run-failure-text";
import {
  START_BLOCKED_CONSEQUENCE,
  START_BLOCKED_TEXTS,
  type StartBlockedReason,
} from "@/client/lib/start-blocked-text";

/**
 * 状態の API の `attention` の1件。人の出番を表す。
 *
 * 形は、サーバーの `Attention`(`src/server/application/attention.ts`)と同じ。
 * 共有の部品は、サーバーの型を import できないので、同じ形を持つ。揃っていることは、アプリの枠で `attention` を渡すところで、型が検査する。
 */
export type AttentionEntry =
  | {
      readonly key: string;
      readonly kind: "start_blocked";
      readonly reason: StartBlockedReason;
    }
  | { readonly key: string; readonly kind: "review_backlog" }
  | {
      readonly key: string;
      readonly kind: "decision_needed";
      readonly reason: keyof typeof CI_PAUSE_TEXTS;
      readonly workItemId: string;
      readonly title: string;
      readonly productId: string | null;
    }
  | {
      readonly key: string;
      readonly kind: "repeated_failure";
      readonly failureKind: keyof typeof FAILURE_TEXTS;
      readonly workItemId: string;
      readonly title: string;
    };

/** ブラウザの通知に出す内容。通知は、題に、してほしいことか起きたことを、本文に、何が止まっているかを出す。 */
export type NotificationContent = {
  /** 何が起きたか、何をしてほしいかの文。 */
  readonly title: string;
  /** 何が止まっているか、どの項目かなど、題に添えるもの。 */
  readonly body: string;
  /** 同じ条件の通知を、重ねずに置き換えるための名前。`attention` の `key` と同じ。 */
  readonly tag: string;
  /** 通知を押したときに開く、このアプリの中のパス。 */
  readonly url: string;
};

/**
 * 通知を入れたことを知らせる通知の `tag`。人の出番(`attention`)の `key` ではない。
 * 人の出番の出し入れ(`syncNotifications`)は、この通知を閉じない。
 */
export const ENABLED_TAG = "enabled";

const REVIEW_BACKLOG_TITLE = "確認待ちが上限に達しました";
const REVIEW_BACKLOG_BODY = "PR を確認すると、次の項目に着手します";
const REPEATED_FAILURE_TITLE = "同じ理由の失敗が続いています";

// 作業項目の実行のタブ。ワークフローの変更の承認も、失敗の理由も、ここにある。
function itemRunsPath(workItemId: string): string {
  return `/items/${encodeURIComponent(workItemId)}/runs`;
}

/**
 * 人の出番から、ブラウザの通知に出す内容を決める。
 *
 * 文は、ファクトリーの知らせと、一覧の行が使うものと同じ(`START_BLOCKED_TEXTS`、`CI_PAUSE_TEXTS`、`FAILURE_TEXTS`)。
 * 失敗の繰り返しの本文は、失敗の文だけにする。2つの失敗は別の項目のものでもあり、項目の名前を出すと、その項目が2回失敗したと読めるため。
 * 行き先は、claude のログインの問題なら設定、項目の問題なら項目の実行のタブ、ほかはホーム。
 * CI の設定を確かめる通知は、項目のプロダクトが分かれば、その設定の画面へ行く。判断はそこのリポジトリの行でするため。
 *
 * @param entry 人の出番の1件。
 * @returns 通知の文、添える内容、`tag`、行き先。
 */
export function notificationContent(
  entry: AttentionEntry,
): NotificationContent {
  switch (entry.kind) {
    case "start_blocked": {
      const login =
        entry.reason === "not_logged_in" || entry.reason === "login_expired";
      return {
        title: START_BLOCKED_TEXTS[entry.reason],
        body: START_BLOCKED_CONSEQUENCE,
        tag: entry.key,
        url: login ? "/settings" : "/",
      };
    }
    case "review_backlog":
      return {
        title: REVIEW_BACKLOG_TITLE,
        body: REVIEW_BACKLOG_BODY,
        tag: entry.key,
        url: "/",
      };
    case "decision_needed":
      return {
        title: CI_PAUSE_TEXTS[entry.reason],
        body: entry.title,
        tag: entry.key,
        url:
          entry.reason === "ci_exposure" && entry.productId !== null
            ? `/products/${encodeURIComponent(entry.productId)}/settings`
            : itemRunsPath(entry.workItemId),
      };
    case "repeated_failure":
      return {
        title: REPEATED_FAILURE_TITLE,
        body: FAILURE_TEXTS[entry.failureKind],
        tag: entry.key,
        url: itemRunsPath(entry.workItemId),
      };
  }
}

/**
 * 通知を入れた直後に出す、確かめの通知の内容。
 *
 * macOS の設定で Chrome の通知が止められていても、ページからは分からない。入れた直後に1つ出して、届くかを、利用者に見てもらう。
 * 人の出番ではないので、`attention` にも、知らせ済みの印にも入れない。
 *
 * @param path 今開いているパス。通知を押すと、ここへ戻る。
 * @returns 通知の内容。
 */
export function enabledNotificationContent(path: string): NotificationContent {
  return {
    title: "通知を有効にしました",
    body: "人の出番が来たら、ここに知らせます",
    tag: ENABLED_TAG,
    url: path,
  };
}
