import { type AttentionEntry, attentionText } from "@/shared/attention-text";
import { scheduledCheckPath } from "@/shared/scheduled-check-path";
import { isLoginReason } from "@/shared/start-blocked-text";

/** 通知に出す内容。Mac の画面のブラウザの通知と、デバイスへの通知が使う。通知は、題に、してほしいことか起きたことを、本文に、何が止まっているか、どのタスクか、いつから起きているかを出す。 */
export type NotificationContent = {
  /** 何が起きたか、何をしてほしいかの文。 */
  readonly title: string;
  /** 何が止まっているか、どのタスクか、いつから起きているかなど、題に添えるもの。 */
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

// タスクの状況のタブ。ワークフローの変更の承認も、失敗の理由も、ここにある。
function itemRunsPath(workItemId: string): string {
  return `/items/${encodeURIComponent(workItemId)}/runs`;
}

// 調査かレビューのタスクの結果のタブ。人の出番は、結果を読むことである。
function itemResultPath(workItemId: string): string {
  return `/items/${encodeURIComponent(workItemId)}/result`;
}

/**
 * 人の出番から、通知に出す内容を決める。
 *
 * 題と本文は、`afktory status` と同じ文である(`attentionText`)。
 * 行き先は、claude か codex のログインの問題なら設定の「作業」のページ、タスクの問題と元の Issue の変化とマージの後の問題ならタスクの状況のタブ、調査かレビューの結果ならタスクの結果のタブ、
 * PR の確認待ちの上限ならタスクの一覧、止まった点検なら点検の画面のその行、内部エラーの急増なら統計の「失敗」のタブ、ほかはホーム。
 *
 * @param entry 人の出番の1件。
 * @returns 通知の文、添える内容、`tag`、行き先。
 */
export function notificationContent(
  entry: AttentionEntry,
): NotificationContent {
  return { ...attentionText(entry), tag: entry.key, url: urlOf(entry) };
}

// 通知を押したときに開く、このアプリの中のパス。
function urlOf(entry: AttentionEntry): string {
  if (entry.kind === "start_blocked") {
    return isLoginReason(entry.reason) ? "/settings/work" : "/";
  }
  if (entry.kind === "review_backlog") return "/";
  if (entry.kind === "scheduled_check_stopped") {
    return scheduledCheckPath(entry);
  }
  if (entry.kind === "phone_registered") return "/settings/devices";
  if (entry.kind === "internal_error_surge") return "/stats/failures";
  // 残りの種類は、どれも1つのタスクを指す。結果が出た知らせだけは、結果のタブを開く。
  return entry.kind === "investigation_reported" ||
    entry.kind === "review_reported"
    ? itemResultPath(entry.workItemId)
    : itemRunsPath(entry.workItemId);
}

/**
 * 人の出番から、デバイスへの通知に出す内容を決める。
 *
 * デバイスの画面は、設定のうち「全般」しか持たない(`MacOnlyPage`)。設定の中を開く通知は、代わりに一覧を開く。
 *
 * @param entry 人の出番の1件。
 * @returns 通知の文、添える内容、`tag`、行き先。
 */
export function phoneNotificationContent(
  entry: AttentionEntry,
): NotificationContent {
  const content = notificationContent(entry);
  if (!content.url.startsWith("/settings/")) return content;
  return {
    ...content,
    ...(entry.kind === "phone_registered" && {
      body: "心当たりがなければ、Mac の画面で外してください。",
    }),
    url: "/",
  };
}

/**
 * 通知を入れた直後に出す、試しの通知の内容。
 *
 * macOS の設定で Chrome の通知が止められていても、ページからは分からない。デバイスへの通知も、届いたかは Mac から分からない。
 * 入れた直後に1つ出して、届くかを、利用者に見てもらう。
 * 人の出番ではないので、`attention` にも、知らせ済みの印にも入れない。
 *
 * @param path 今開いているパス。通知を押すと、ここへ戻る。
 * @returns 通知の内容。
 */
export function enabledNotificationContent(path: string): NotificationContent {
  return {
    title: "通知を有効にしました",
    body: "対応が必要になったらここに通知します",
    tag: ENABLED_TAG,
    url: path,
  };
}
